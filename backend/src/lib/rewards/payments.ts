import crypto from 'crypto';
import { prisma } from '../../db';
import { HttpError } from '../core/httpError';
import { getSettings } from '../core/settings';
import { callbackUrlFor, maskMsisdn, normalizeUgMsisdn, resolveProvider } from '../momo';
import { ProviderError } from '../momo/types';
import { notify } from './notify';
import { activate, logEvent, shortCode } from './promotions';
import { lockCreator } from './points';

/**
 * Collecting a promotion fee through MTN or Airtel mobile money.
 *
 * The provider is the source of truth. A callback never settles anything by itself: it only makes us ask the provider for the
 * payment's real status (syncPayment). If a callback is lost, the poller (jobs.ts) asks anyway. Every state change is a
 * conditional update, so callbacks, polls and admin actions racing each other can settle a payment only once.
 */
export const PAYMENT_EXPIRY_MS = 10 * 60_000;
export const MAX_ATTEMPTS_PER_APPLICATION = 5;
const OPEN = ['initiated', 'pending'];
/** A success from the provider is still honoured after our own timeout. */
const PROVIDER_SETTLEABLE = ['initiated', 'pending', 'expired'];
const ADMIN_SETTLEABLE = ['initiated', 'pending', 'expired', 'failed', 'cancelled'];
const fmtUgx = (n: number) => `UGX ${n.toLocaleString('en-US')}`;

export async function payEvent(db: any, paymentId: string, type: string, detail = '', actor = 'system') {
  return db.momoPaymentEvent.create({ data: { paymentId, type, actor, detail: detail.slice(0, 500) } });
}

const FRIENDLY: Record<string, string> = {
  PAYER_NOT_FOUND: 'That number is not registered for mobile money.',
  NOT_ENOUGH_FUNDS: 'There was not enough money in the mobile-money account.',
  PAYER_LIMIT_REACHED: 'The mobile-money account has reached its limit.',
  APPROVAL_REJECTED: 'The payment was declined on the phone.',
  EXPIRED: 'The request expired before it was approved on the phone.',
  TRANSACTION_CANCELED: 'The payment was cancelled.',
  TF: 'The payment was not approved.',
};
export const friendlyFailure = (code: string, fallback: string) => FRIENDLY[code] ?? (fallback || 'The payment did not go through.');

export const serializePayment = (p: any, opts: { admin?: boolean } = {}) => ({
  id: p.id,
  ref: p.ref,
  applicationId: p.applicationId,
  provider: p.provider as string,
  phone: opts.admin ? p.msisdn : maskMsisdn(p.msisdn),
  amountUgx: p.amountUgx,
  currency: p.currency,
  status: p.status as string,
  providerRef: p.providerRef ?? null,
  failureReason: p.failureReason,
  manual: p.manual,
  followUp: p.followUp,
  followUpResolvedAt: p.followUpResolvedAt ?? null,
  expiresAt: p.expiresAt,
  lastCheckedAt: p.lastCheckedAt,
  settledAt: p.settledAt,
  createdAt: p.createdAt,
});

// ------------------------------------------------------------------ starting a payment

export async function startMomoPayment(p: { sessionId: string; applicationId: string; network: unknown; phone: unknown }) {
  const settings = await getSettings();
  if (!settings.promotions.enabled) throw new HttpError(503, 'Product promotion is paused right now.', { code: 'PROMOTIONS_OFF' });
  const network = p.network === 'mtn' || p.network === 'airtel' ? p.network : null;
  if (!network) throw new HttpError(400, 'Choose MTN or Airtel');
  if (!settings.promotions[network]) throw new HttpError(409, `${network === 'mtn' ? 'MTN' : 'Airtel'} payments are switched off right now. Try the other network or pay with points.`, { code: 'NETWORK_OFF' });
  const provider = resolveProvider(network);
  if (!provider) throw new HttpError(503, `${network === 'mtn' ? 'MTN' : 'Airtel'} payments are not set up yet.`, { code: 'PROVIDER_NOT_CONFIGURED' });
  const msisdn = normalizeUgMsisdn(p.phone);
  if (!msisdn) throw new HttpError(400, 'Enter a valid Uganda mobile number, for example 0772 123 456.', { code: 'INVALID_PHONE' });

  const created = await prisma.$transaction(async (tx: any) => {
    await lockCreator(tx, p.sessionId);
    const app = await tx.promotionApplication.findUnique({ where: { id: p.applicationId } });
    if (!app || app.sessionId !== p.sessionId) throw new HttpError(404, 'Application not found');
    if (app.status !== 'approved') throw new HttpError(409, 'This application is not waiting for payment.');
    if (app.payBy && app.payBy <= new Date()) throw new HttpError(409, 'The payment window for this application has closed.', { code: 'PAY_WINDOW_CLOSED' });
    if (app.feeUgx <= 0) throw new HttpError(409, 'There is no fee to pay for this application.');
    const open = await tx.momoPayment.findFirst({ where: { applicationId: app.id, status: { in: OPEN } }, orderBy: { createdAt: 'desc' } });
    if (open && open.expiresAt > new Date()) return { payment: open, reused: true, app };
    const attempts = await tx.momoPayment.count({ where: { applicationId: app.id } });
    if (attempts >= MAX_ATTEMPTS_PER_APPLICATION) {
      throw new HttpError(429, 'Too many payment attempts for this application. Please contact support.', { code: 'TOO_MANY_ATTEMPTS' });
    }
    let payment: any = null;
    for (let i = 0; i < 4 && !payment; i++) {
      try {
        payment = await tx.momoPayment.create({
          data: {
            id: crypto.randomUUID(), ref: `PV-${shortCode(8)}`, applicationId: app.id, sessionId: p.sessionId, provider: network, msisdn,
            amountUgx: app.feeUgx, status: 'initiated', expiresAt: new Date(Date.now() + PAYMENT_EXPIRY_MS),
          },
        });
      } catch (err: any) {
        if (err?.code !== 'P2002' || i === 3) throw err;
      }
    }
    await payEvent(tx, payment.id, 'created', `${network.toUpperCase()} ${maskMsisdn(msisdn)} ${fmtUgx(app.feeUgx)}`, 'applicant');
    await logEvent(tx, app.id, 'payment_started', 'applicant', `${network === 'mtn' ? 'MTN' : 'Airtel'} ${maskMsisdn(msisdn)} · ${payment.ref}`);
    return { payment, reused: false, app };
  });
  if (created.reused) return { payment: created.payment, reused: true };

  const { payment, app } = created;
  try {
    const sent = await provider.requestPayment({
      id: payment.id, ref: payment.ref, msisdn, amountUgx: payment.amountUgx,
      message: `Piitrade promotion ${app.ref}`, callbackUrl: callbackUrlFor(network, payment.id),
    });
    const upd = await prisma.momoPayment.update({ where: { id: payment.id }, data: { status: 'pending', providerRef: sent.providerRef ?? null } });
    await payEvent(prisma, payment.id, 'request_sent', `${provider.name} accepted the request`);
    return { payment: upd, reused: false };
  } catch (err) {
    if (err instanceof ProviderError && err.kind === 'rejected') {
      await settleFailure(payment.id, err.code, err.message);
      throw new HttpError(422, friendlyFailure(err.code, err.message), { code: 'PROVIDER_REJECTED' });
    }
    // We can't tell whether the request arrived. Keep it open: the poller finds out from the provider.
    await prisma.momoPayment.update({ where: { id: payment.id }, data: { status: 'pending' } });
    await payEvent(prisma, payment.id, 'request_unconfirmed', err instanceof Error ? err.message : 'unknown error');
    return { payment: await prisma.momoPayment.findUnique({ where: { id: payment.id } }), reused: false, unconfirmed: true };
  }
}

// ------------------------------------------------------------------ settling

/** Provider says paid (or an admin confirms the money arrived). Idempotent. */
export async function settleSuccess(paymentId: string, o: { providerRef?: string; actor?: string; manual?: boolean; note?: string; from?: string[] } = {}) {
  const actor = o.actor ?? 'system';
  const out = await prisma.$transaction(async (tx: any) => {
    const r = await tx.momoPayment.updateMany({
      where: { id: paymentId, status: { in: o.from ?? PROVIDER_SETTLEABLE } },
      data: { status: 'successful', settledAt: new Date(), manual: !!o.manual, failureCode: '', failureReason: '', ...(o.providerRef ? { providerRef: o.providerRef } : {}) },
    });
    if (r.count !== 1) return null;
    const payment = await tx.momoPayment.findUnique({ where: { id: paymentId } });
    await payEvent(tx, paymentId, o.manual ? 'marked_received' : 'successful', `${o.providerRef ? `Provider ref ${o.providerRef}. ` : ''}${o.note ?? ''}`.trim(), actor);
    const app = await tx.promotionApplication.findUnique({ where: { id: payment.applicationId }, include: { package: true } });
    let outcome: 'activated' | 'duplicate' | 'unapplied' = 'unapplied';
    if (app && ['approved', 'lapsed'].includes(app.status)) {
      const live = await activate(tx, app, o.manual ? 'manual' : 'momo', actor, `${payment.ref}`);
      outcome = live ? 'activated' : 'duplicate';
    } else if (app && ['active', 'suspended', 'completed'].includes(app.status)) {
      outcome = 'duplicate';
    }
    if (outcome !== 'activated') {
      const why = outcome === 'duplicate'
        ? `Duplicate payment: ${app?.ref} was already paid. Refund ${fmtUgx(payment.amountUgx)} to the payer.`
        : `Money received but application ${app?.ref ?? '(missing)'} is ${app?.status ?? 'unknown'}. Refund ${fmtUgx(payment.amountUgx)} to the payer or reinstate the application.`;
      await tx.momoPayment.update({ where: { id: paymentId }, data: { followUp: why, followUpResolvedAt: null } });
      await payEvent(tx, paymentId, 'follow_up_flagged', why);
    }
    return { payment, app, outcome };
  });
  if (!out) return { changed: false as const };
  if (out.app) {
    if (out.outcome === 'activated') await notify(out.app.sessionId, 'promotion', `Payment of ${fmtUgx(out.payment.amountUgx)} received. "${out.app.title}" is now live.`);
    else await notify(out.app.sessionId, 'promotion', `We received ${fmtUgx(out.payment.amountUgx)} for "${out.app.title}" but could not apply it. The team will follow up with you.`);
  }
  return { changed: true as const, outcome: out.outcome };
}

export async function settleFailure(paymentId: string, code: string, reason: string, status: 'failed' | 'expired' = 'failed') {
  const friendly = friendlyFailure(code, reason);
  const out = await prisma.$transaction(async (tx: any) => {
    const r = await tx.momoPayment.updateMany({
      where: { id: paymentId, status: { in: OPEN } },
      data: { status, failureCode: code.slice(0, 60), failureReason: friendly.slice(0, 200), settledAt: new Date() },
    });
    if (r.count !== 1) return null;
    const payment = await tx.momoPayment.findUnique({ where: { id: paymentId } });
    await payEvent(tx, paymentId, status === 'expired' ? 'expired' : 'failed', `${code}: ${friendly}`);
    await logEvent(tx, payment.applicationId, status === 'expired' ? 'payment_expired' : 'payment_failed', 'system', `${payment.ref}: ${friendly}`);
    const app = await tx.promotionApplication.findUnique({ where: { id: payment.applicationId } });
    return { payment, app };
  });
  if (out?.app) await notify(out.app.sessionId, 'promotion', `Your payment for "${out.app.title}" did not go through. ${friendly} You can try again.`);
  return !!out;
}


// ------------------------------------------------------------------ asking the provider

/** Asks the provider where a payment stands and applies the answer. Safe to call from anywhere, any number of times. */
export async function syncPayment(paymentId: string, o: { actor?: string; log?: boolean } = {}) {
  const payment = await prisma.momoPayment.findUnique({ where: { id: paymentId } });
  if (!payment) throw new HttpError(404, 'Payment not found');
  if (!PROVIDER_SETTLEABLE.includes(payment.status)) return payment;
  const now = new Date();

  // The request never got as far as the provider (we crashed between creating the row and sending it).
  if (payment.status === 'initiated' && now.getTime() - payment.createdAt.getTime() > 2 * 60_000) {
    await settleFailure(paymentId, 'REQUEST_NOT_SENT', 'The payment request was never sent. Please try again.');
    return prisma.momoPayment.findUnique({ where: { id: paymentId } });
  }

  const provider = resolveProvider(payment.provider as 'mtn' | 'airtel');
  if (!provider) return payment;
  let status;
  try {
    status = await provider.getStatus({ id: payment.id, providerRef: payment.providerRef });
  } catch (err) {
    await prisma.momoPayment.update({ where: { id: paymentId }, data: { lastCheckedAt: now } });
    if (o.log) await payEvent(prisma, paymentId, 'status_error', err instanceof Error ? err.message : 'unknown error', o.actor);
    return prisma.momoPayment.findUnique({ where: { id: paymentId } });
  }
  await prisma.momoPayment.update({ where: { id: paymentId }, data: { lastCheckedAt: now } });
  if (o.log) await payEvent(prisma, paymentId, 'status_check', `${provider.name}: ${status.status}${status.code ? ` (${status.code})` : ''}`, o.actor);

  if (status.status === 'successful') await settleSuccess(paymentId, { providerRef: status.providerRef, actor: o.actor });
  else if (status.status === 'failed') await settleFailure(paymentId, status.code || 'FAILED', status.reason || '');
  else if (payment.status !== 'expired' && payment.expiresAt <= now) await settleFailure(paymentId, 'EXPIRED', 'The request expired before it was approved on the phone.', 'expired');
  return prisma.momoPayment.findUnique({ where: { id: paymentId } });
}

/** A provider callback arrived. We trust nothing in it except which payment to re-check. */
export async function handleCallback(paymentId: string) {
  const exists = await prisma.momoPayment.findUnique({ where: { id: paymentId }, select: { id: true } });
  if (!exists) return false;
  await payEvent(prisma, paymentId, 'callback_received', 'Provider callback');
  await syncPayment(paymentId, { log: true });
  return true;
}

/** Background poll: open payments, plus recently expired ones in case the payer approved late. */
export async function pollOpenPayments(limit = 50, now = new Date()): Promise<number> {
  const stale = new Date(now.getTime() - 15_000);
  const rows: any[] = await prisma.momoPayment.findMany({
    where: {
      OR: [
        { status: { in: OPEN } },
        { status: 'expired', createdAt: { gte: new Date(now.getTime() - 6 * 3_600_000) } },
      ],
    },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
  let n = 0;
  for (const p of rows) {
    if (p.lastCheckedAt && p.lastCheckedAt > stale) continue;
    try {
      await syncPayment(p.id);
      n++;
    } catch (err) {
      console.error('payment poll failed', p.id, err);
    }
  }
  return n;
}

// ------------------------------------------------------------------ admin actions

export async function markReceived(paymentId: string, admin: string, o: { providerRef?: unknown; note?: unknown }) {
  const note = typeof o.note === 'string' ? o.note.trim() : '';
  if (note.length < 3) throw new HttpError(400, 'Say how you confirmed the money arrived (for example the provider statement reference).');
  const providerRef = typeof o.providerRef === 'string' && o.providerRef.trim() ? o.providerRef.trim().slice(0, 80) : undefined;
  const r = await settleSuccess(paymentId, { providerRef, actor: admin, manual: true, note, from: ADMIN_SETTLEABLE });
  if (!r.changed) throw new HttpError(409, 'This payment is already marked successful.');
  return r;
}

export async function cancelPayment(paymentId: string, admin: string, note: unknown) {
  const n = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const r = await prisma.momoPayment.updateMany({ where: { id: paymentId, status: { in: OPEN } }, data: { status: 'cancelled', settledAt: new Date(), failureReason: n || 'Cancelled by an admin' } });
  if (r.count !== 1) throw new HttpError(409, 'Only a payment that is still waiting can be cancelled.');
  await payEvent(prisma, paymentId, 'cancelled', n, admin);
}

export async function resolveFollowUp(paymentId: string, admin: string, note: unknown) {
  const n = typeof note === 'string' ? note.trim().slice(0, 200) : '';
  const r = await prisma.momoPayment.updateMany({ where: { id: paymentId, NOT: { followUp: '' }, followUpResolvedAt: null }, data: { followUpResolvedAt: new Date() } });
  if (r.count !== 1) throw new HttpError(409, 'Nothing to resolve on this payment.');
  await payEvent(prisma, paymentId, 'follow_up_resolved', n, admin);
}
