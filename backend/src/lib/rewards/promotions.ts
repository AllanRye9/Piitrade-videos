import crypto from 'crypto';
import { prisma } from '../../db';
import { HttpError } from '../core/httpError';
import { getSettings } from '../core/settings';
import { hostMatchesSite, normalizeProductUrl } from '../shops/attribution';
import { notify } from './notify';
import { refundSpend, spendPoints, lockCreator } from './points';

/**
 * Paid product promotion. A user applies for a product to be promoted; an admin reviews it and quotes the fee; the user
 * then pays that fee with MTN/Airtel mobile money (lib/rewards/payments.ts) or with points; the promotion goes live.
 * The fee is collected AFTER approval, so a rejected application never needs a refund.
 */
export const STATUSES = ['pending_review', 'approved', 'rejected', 'active', 'suspended', 'completed', 'cancelled', 'lapsed'] as const;
export type PromotionStatus = (typeof STATUSES)[number];
/** Statuses that count against a user's "open applications" limit. */
export const OPEN_STATUSES = ['pending_review', 'approved'];
/** A product in one of these is already being promoted (or booked to be). */
export const LIVE_STATUSES = ['active', 'suspended'];

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const shortCode = (n: number): string => Array.from(crypto.randomBytes(n), (b) => ALPHABET[b % ALPHABET.length]).join('');
const fmtUgx = (n: number) => `UGX ${n.toLocaleString('en-US')}`;
const fmtDay = (d: Date) => d.toISOString().slice(0, 10);

export async function logEvent(db: any, applicationId: string, type: string, actor: string, detail = '', internal = false) {
  return db.promotionEvent.create({ data: { applicationId, type, actor, detail: detail.slice(0, 500), internal } });
}

/** The product link must be on a connected, active shop (same rule as pinning a product to a video). */
export async function resolveProduct(rawUrl: unknown): Promise<{ site: any; url: string; urlKey: string }> {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const urlKey = url ? normalizeProductUrl(url) : null;
  if (!urlKey) throw new HttpError(400, 'Enter the full link to the product (starting with https://)');
  const sites: any[] = await prisma.site.findMany({ where: { active: true } });
  const site = sites.find((s) => hostMatchesSite(url, s.baseUrl));
  if (!site) throw new HttpError(400, 'That product is not on a connected shop yet. Only products from partner shops can be promoted.');
  return { site, url, urlKey };
}

function cleanText(v: unknown, field: string, min: number, max: number): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length < min) throw new HttpError(400, min > 0 ? `${field} must be at least ${min} characters` : `${field} is required`);
  if (t.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return t;
}

// ------------------------------------------------------------------ user actions

export async function createApplication(sessionId: string, body: { productUrl?: unknown; title?: unknown; description?: unknown; packageId?: unknown }) {
  const settings = await getSettings();
  if (!settings.promotions.enabled) throw new HttpError(503, 'Product promotion is paused right now. Please try again later.', { code: 'PROMOTIONS_OFF' });
  const title = cleanText(body.title, 'Title', 3, 80);
  const description = body.description == null || body.description === '' ? '' : cleanText(body.description, 'Description', 0, 500);
  const pack = typeof body.packageId === 'string' ? await prisma.promotionPackage.findUnique({ where: { id: body.packageId } }) : null;
  if (!pack || !pack.active) throw new HttpError(400, 'Choose a promotion package');
  const { site, url, urlKey } = await resolveProduct(body.productUrl);

  return prisma.$transaction(async (tx: any) => {
    await lockCreator(tx, sessionId);
    const live = await tx.promotionApplication.findFirst({ where: { urlKey, status: { in: LIVE_STATUSES } }, orderBy: { endsAt: 'desc' } });
    if (live && live.endsAt && live.endsAt > new Date()) {
      throw new HttpError(409, `This product is already being promoted until ${fmtDay(live.endsAt)}.`, { code: 'ALREADY_PROMOTED' });
    }
    const mine = await tx.promotionApplication.findFirst({ where: { sessionId, urlKey, status: { in: OPEN_STATUSES } } });
    if (mine) throw new HttpError(409, 'You already have an application for this product.', { code: 'DUPLICATE_APPLICATION' });
    const open = await tx.promotionApplication.count({ where: { sessionId, status: { in: OPEN_STATUSES } } });
    if (open >= settings.promotions.maxOpenPerUser) {
      throw new HttpError(429, `You can have ${settings.promotions.maxOpenPerUser} applications waiting at a time. Finish or cancel one first.`, { code: 'TOO_MANY_OPEN' });
    }
    let app: any = null;
    for (let i = 0; i < 4 && !app; i++) {
      try {
        app = await tx.promotionApplication.create({
          data: { ref: `PR-${shortCode(6)}`, sessionId, siteId: site.id, productUrl: url, urlKey, title, description, packageId: pack.id, status: 'pending_review' },
        });
      } catch (err: any) {
        if (err?.code !== 'P2002' || i === 3) throw err; // ref collision: try another
      }
    }
    await logEvent(tx, app.id, 'submitted', 'applicant', `${pack.name} package`);
    return app;
  });
}

export async function cancelByApplicant(id: string, sessionId: string) {
  return prisma.$transaction(async (tx: any) => {
    const app = await tx.promotionApplication.findUnique({ where: { id } });
    if (!app || app.sessionId !== sessionId) throw new HttpError(404, 'Application not found');
    const busy = await tx.momoPayment.count({ where: { applicationId: id, status: { in: ['initiated', 'pending'] } } });
    if (busy) throw new HttpError(409, 'A mobile-money payment is still in progress. Wait for it to finish, then try again.', { code: 'PAYMENT_IN_PROGRESS' });
    const r = await tx.promotionApplication.updateMany({ where: { id, status: { in: OPEN_STATUSES } }, data: { status: 'cancelled' } });
    if (r.count !== 1) throw new HttpError(409, 'This application can no longer be cancelled.');
    await logEvent(tx, id, 'cancelled', 'applicant');
    return tx.promotionApplication.findUnique({ where: { id } });
  });
}

/** Pay the quoted fee with points. Spending and going live happen in one transaction, so there is no state where points are gone but nothing happened. */
export async function payWithPoints(id: string, sessionId: string) {
  const settings = await getSettings();
  if (!settings.promotions.allowPoints || !settings.rewards.enabled) throw new HttpError(403, 'Paying with points is not available right now.', { code: 'POINTS_OFF' });
  const result = await prisma.$transaction(async (tx: any) => {
    const app = await tx.promotionApplication.findUnique({ where: { id }, include: { package: true } });
    if (!app || app.sessionId !== sessionId) throw new HttpError(404, 'Application not found');
    if (app.status !== 'approved') throw new HttpError(409, 'This application is not waiting for payment.');
    if (app.payBy && app.payBy <= new Date()) throw new HttpError(409, 'The payment window for this application has closed.', { code: 'PAY_WINDOW_CLOSED' });
    if (!app.pointsCost || app.pointsCost <= 0) throw new HttpError(409, 'This promotion cannot be paid for with points.', { code: 'NO_POINTS_PRICE' });
    const busy = await tx.momoPayment.count({ where: { applicationId: id, status: { in: ['initiated', 'pending'] } } });
    if (busy) throw new HttpError(409, 'A mobile-money payment is in progress for this application.', { code: 'PAYMENT_IN_PROGRESS' });
    const activated = await activate(tx, app, 'points', 'applicant', `${app.pointsCost} points`);
    if (!activated) throw new HttpError(409, 'This application was just updated. Refresh and try again.');
    await spendPoints(tx, { sessionId, points: app.pointsCost, threshold: settings.rewards.redeemThreshold, applicationId: id, note: `Promotion ${app.ref}` });
    return activated;
  });
  await notify(sessionId, 'promotion', `Your promotion "${result.title}" is paid for and goes live ${result.startsAt <= new Date() ? 'now' : fmtDay(result.startsAt)}.`);
  return result;
}

// ------------------------------------------------------------------ going live

/**
 * approved/lapsed → active. If the same product is already booked, the new run starts when the earlier one ends.
 * Conditional on the current status, so two payments or callbacks arriving together can only activate once. Returns null if it lost.
 */
export async function activate(tx: any, app: any, paidWith: 'momo' | 'points' | 'free' | 'manual', actor: string, detail: string) {
  const pack = app.package ?? (await tx.promotionPackage.findUnique({ where: { id: app.packageId } }));
  const now = new Date();
  const prev = await tx.promotionApplication.findFirst({ where: { urlKey: app.urlKey, status: { in: LIVE_STATUSES }, NOT: { id: app.id } }, orderBy: { endsAt: 'desc' } });
  const startsAt = prev?.endsAt && prev.endsAt > now ? prev.endsAt : now;
  const endsAt = new Date(startsAt.getTime() + pack.durationDays * DAY_MS);
  const r = await tx.promotionApplication.updateMany({
    where: { id: app.id, status: { in: ['approved', 'lapsed'] } },
    data: { status: 'active', paidWith, paidAt: now, startsAt, endsAt },
  });
  if (r.count !== 1) return null;
  await logEvent(tx, app.id, 'paid', actor, `Paid with ${paidWith === 'momo' ? 'mobile money' : paidWith}${detail ? ` (${detail})` : ''}`);
  await logEvent(tx, app.id, 'activated', 'system', `Runs ${fmtDay(startsAt)} to ${fmtDay(endsAt)}`);
  return tx.promotionApplication.findUnique({ where: { id: app.id } });
}

// ------------------------------------------------------------------ admin actions

const INT = (v: unknown, field: string, min: number, max: number): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number between ${min} and ${max}`);
  return n;
};

export async function approve(id: string, admin: string, body: { feeUgx?: unknown; pointsCost?: unknown; note?: unknown }) {
  const settings = await getSettings();
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
  const out = await prisma.$transaction(async (tx: any) => {
    const app = await tx.promotionApplication.findUnique({ where: { id }, include: { package: true } });
    if (!app) throw new HttpError(404, 'Application not found');
    if (app.status !== 'pending_review') throw new HttpError(409, `This application is already ${app.status.replace('_', ' ')}.`);
    const feeUgx = body.feeUgx === undefined ? app.package.feeUgx : INT(body.feeUgx, 'Fee', 0, 100_000_000);
    const pointsCost = body.pointsCost === undefined ? app.package.pointsCost : INT(body.pointsCost, 'Points price', 0, 1_000_000);
    const live = await tx.promotionApplication.findFirst({ where: { urlKey: app.urlKey, status: { in: LIVE_STATUSES }, NOT: { id } } });
    if (live && live.endsAt && live.endsAt > new Date() && live.sessionId !== app.sessionId) {
      throw new HttpError(409, `Another promotion for this product runs until ${fmtDay(live.endsAt)}. Reject this one or ask the applicant to apply again later.`);
    }
    const payBy = new Date(Date.now() + settings.promotions.payWindowHours * HOUR_MS);
    const r = await tx.promotionApplication.updateMany({
      where: { id, status: 'pending_review' },
      data: { status: 'approved', feeUgx, pointsCost, payBy, reviewedBy: admin, reviewedAt: new Date(), reviewNote: note },
    });
    if (r.count !== 1) throw new HttpError(409, 'This application was just reviewed by someone else.');
    await logEvent(tx, id, 'approved', admin, `Fee ${fmtUgx(feeUgx)} or ${pointsCost} points; pay by ${payBy.toISOString().slice(0, 16).replace('T', ' ')} UTC${note ? `. Note: ${note}` : ''}`);
    const fresh = await tx.promotionApplication.findUnique({ where: { id }, include: { package: true } });
    // A free promotion has nothing to collect: it goes live straight away.
    if (feeUgx === 0) return (await activate(tx, fresh, 'free', admin, 'no fee')) ?? fresh;
    return fresh;
  });
  if (out.status === 'active') await notify(out.sessionId, 'promotion', `"${out.title}" was approved and is live until ${fmtDay(out.endsAt)}.`);
  else await notify(out.sessionId, 'promotion', `"${out.title}" was approved. Pay ${fmtUgx(out.feeUgx)}${out.pointsCost ? ` or ${out.pointsCost} points` : ''} by ${fmtDay(out.payBy)} to go live.`);
  return out;
}

export async function reject(id: string, admin: string, reason: unknown) {
  const why = cleanText(reason, 'Reason', 3, 300);
  const out = await prisma.$transaction(async (tx: any) => {
    const r = await tx.promotionApplication.updateMany({ where: { id, status: 'pending_review' }, data: { status: 'rejected', reviewedBy: admin, reviewedAt: new Date(), reviewNote: why } });
    if (r.count !== 1) throw new HttpError(409, 'Only applications waiting for review can be rejected.');
    await logEvent(tx, id, 'rejected', admin, why);
    return tx.promotionApplication.findUnique({ where: { id } });
  });
  await notify(out.sessionId, 'promotion', `"${out.title}" was not approved: ${why}`);
  return out;
}

export async function suspend(id: string, admin: string, reason: unknown) {
  const why = cleanText(reason, 'Reason', 3, 300);
  const out = await prisma.$transaction(async (tx: any) => {
    const r = await tx.promotionApplication.updateMany({ where: { id, status: 'active' }, data: { status: 'suspended' } });
    if (r.count !== 1) throw new HttpError(409, 'Only a live promotion can be paused.');
    await logEvent(tx, id, 'suspended', admin, why);
    return tx.promotionApplication.findUnique({ where: { id } });
  });
  await notify(out.sessionId, 'promotion', `"${out.title}" was paused: ${why}`);
  return out;
}

/** Resuming adds the paused time back, so a pause never eats into what was paid for. */
export async function resume(id: string, admin: string) {
  const out = await prisma.$transaction(async (tx: any) => {
    const app = await tx.promotionApplication.findUnique({ where: { id } });
    if (!app || app.status !== 'suspended') throw new HttpError(409, 'Only a paused promotion can be resumed.');
    const since = await tx.promotionEvent.findFirst({ where: { applicationId: id, type: 'suspended' }, orderBy: { createdAt: 'desc' } });
    const pausedMs = since ? Math.max(0, Date.now() - since.createdAt.getTime()) : 0;
    const endsAt = app.endsAt ? new Date(app.endsAt.getTime() + pausedMs) : app.endsAt;
    const r = await tx.promotionApplication.updateMany({ where: { id, status: 'suspended' }, data: { status: 'active', endsAt } });
    if (r.count !== 1) throw new HttpError(409, 'This promotion was just updated. Refresh and try again.');
    await logEvent(tx, id, 'resumed', admin, endsAt ? `Now runs until ${fmtDay(endsAt)}` : '');
    return tx.promotionApplication.findUnique({ where: { id } });
  });
  await notify(out.sessionId, 'promotion', `"${out.title}" is live again until ${fmtDay(out.endsAt)}.`);
  return out;
}

export async function extend(id: string, admin: string, days: unknown, note: unknown) {
  const d = INT(days, 'Days', 1, 365);
  const out = await prisma.$transaction(async (tx: any) => {
    const app = await tx.promotionApplication.findUnique({ where: { id } });
    if (!app || !['active', 'suspended'].includes(app.status) || !app.endsAt) throw new HttpError(409, 'Only a live or paused promotion can be extended.');
    const endsAt = new Date(app.endsAt.getTime() + d * DAY_MS);
    const r = await tx.promotionApplication.updateMany({ where: { id, status: app.status }, data: { endsAt } });
    if (r.count !== 1) throw new HttpError(409, 'This promotion was just updated. Refresh and try again.');
    await logEvent(tx, id, 'extended', admin, `+${d} day${d === 1 ? '' : 's'} (now until ${fmtDay(endsAt)})${typeof note === 'string' && note.trim() ? `. ${note.trim().slice(0, 200)}` : ''}`);
    return tx.promotionApplication.findUnique({ where: { id } });
  });
  await notify(out.sessionId, 'promotion', `"${out.title}" was extended by ${d} day${d === 1 ? '' : 's'}, until ${fmtDay(out.endsAt)}.`);
  return out;
}

/**
 * Admin cancels any not-yet-finished application. With `refund`, points paid are returned; a mobile-money payment can't be
 * reversed from here (no payout channel), so it is flagged on the payment for finance to send back by hand.
 */
export async function adminCancel(id: string, admin: string, p: { refund?: boolean; note?: unknown }) {
  const note = cleanText(p.note, 'Reason', 3, 300);
  const out = await prisma.$transaction(async (tx: any) => {
    const app = await tx.promotionApplication.findUnique({ where: { id } });
    if (!app) throw new HttpError(404, 'Application not found');
    const busy = await tx.momoPayment.count({ where: { applicationId: id, status: { in: ['initiated', 'pending'] } } });
    if (busy) throw new HttpError(409, 'A mobile-money payment is in progress. Cancel or re-check it first.', { code: 'PAYMENT_IN_PROGRESS' });
    const r = await tx.promotionApplication.updateMany({ where: { id, status: { in: ['pending_review', 'approved', 'active', 'suspended', 'lapsed'] } }, data: { status: 'cancelled' } });
    if (r.count !== 1) throw new HttpError(409, 'This application cannot be cancelled in its current state.');
    let refunded = '';
    if (p.refund && app.paidAt) {
      if (app.paidWith === 'points') {
        const spend = await tx.pointEntry.findFirst({ where: { applicationId: id, kind: 'spend' } });
        if (spend && (await refundSpend(tx, spend, `Refund for ${app.ref}`))) refunded = `${spend.points * -1} points returned`;
      } else if (app.paidWith === 'momo' || app.paidWith === 'manual') {
        const pay = await tx.momoPayment.findFirst({ where: { applicationId: id, status: 'successful' } });
        if (pay) {
          await tx.momoPayment.update({ where: { id: pay.id }, data: { followUp: `Refund due: send ${fmtUgx(pay.amountUgx)} back to the payer (application ${app.ref} was cancelled).`, followUpResolvedAt: null } });
          refunded = 'mobile-money refund flagged for finance';
        }
      }
    }
    await logEvent(tx, id, 'cancelled', admin, `${note}${refunded ? ` — ${refunded}` : ''}`);
    return tx.promotionApplication.findUnique({ where: { id } });
  });
  await notify(out.sessionId, 'promotion', `"${out.title}" was cancelled: ${note}`);
  return out;
}

export async function addNote(id: string, admin: string, text: unknown, visibleToApplicant: boolean) {
  const t = cleanText(text, 'Note', 1, 400);
  const app = await prisma.promotionApplication.findUnique({ where: { id } });
  if (!app) throw new HttpError(404, 'Application not found');
  await logEvent(prisma, id, 'note', admin, t, !visibleToApplicant);
  if (visibleToApplicant) await notify(app.sessionId, 'promotion', `Update on "${app.title}": ${t}`);
}

// ------------------------------------------------------------------ background jobs

/** Live promotions whose time is up become completed. */
export async function completeExpired(now = new Date()): Promise<number> {
  const due: any[] = await prisma.promotionApplication.findMany({ where: { status: 'active', endsAt: { lte: now } }, take: 100 });
  let n = 0;
  for (const a of due) {
    const r = await prisma.promotionApplication.updateMany({ where: { id: a.id, status: 'active' }, data: { status: 'completed' } });
    if (r.count === 1) {
      n++;
      await logEvent(prisma, a.id, 'completed', 'system', `${a.clicks} click${a.clicks === 1 ? '' : 's'} while live`);
      await notify(a.sessionId, 'promotion', `Your promotion "${a.title}" has finished. It received ${a.clicks} click${a.clicks === 1 ? '' : 's'}.`);
    }
  }
  return n;
}

/** Approved applications nobody paid for in time lapse (unless a payment is still in flight). */
export async function lapseUnpaid(now = new Date()): Promise<number> {
  const due: any[] = await prisma.promotionApplication.findMany({ where: { status: 'approved', payBy: { lte: now } }, take: 100 });
  let n = 0;
  for (const a of due) {
    const busy = await prisma.momoPayment.count({ where: { applicationId: a.id, status: { in: ['initiated', 'pending'] } } });
    if (busy) continue;
    const r = await prisma.promotionApplication.updateMany({ where: { id: a.id, status: 'approved' }, data: { status: 'lapsed' } });
    if (r.count === 1) {
      n++;
      await logEvent(prisma, a.id, 'lapsed', 'system', 'Not paid within the payment window');
      await notify(a.sessionId, 'promotion', `The payment window for "${a.title}" has closed. You can apply again any time.`);
    }
  }
  return n;
}

/** One reminder, in the last 24 hours before an approved application lapses. */
export async function sendPaymentReminders(now = new Date()): Promise<number> {
  const soon = new Date(now.getTime() + 24 * HOUR_MS);
  const due: any[] = await prisma.promotionApplication.findMany({ where: { status: 'approved', remindedAt: null, payBy: { gt: now, lte: soon } }, take: 100 });
  let n = 0;
  for (const a of due) {
    const r = await prisma.promotionApplication.updateMany({ where: { id: a.id, status: 'approved', remindedAt: null }, data: { remindedAt: now } });
    if (r.count === 1) {
      n++;
      await logEvent(prisma, a.id, 'reminder', 'system', 'Payment reminder sent');
      await notify(a.sessionId, 'promotion', `Reminder: pay ${fmtUgx(a.feeUgx)} for "${a.title}" by ${fmtDay(a.payBy)} to go live.`);
    }
  }
  return n;
}

// ------------------------------------------------------------------ public helpers

/** Promotions that are live right now. */
export async function activePromotions(now = new Date()): Promise<any[]> {
  return prisma.promotionApplication.findMany({
    where: { status: 'active', startsAt: { lte: now }, endsAt: { gt: now } },
    orderBy: { startsAt: 'desc' },
    include: { site: { select: { name: true, slug: true, currency: true } } },
    take: 50,
  });
}

/** Count an outbound click on a promoted product. Fire-and-forget; never affects the click itself. */
export function bumpPromotionClicks(urlKey: string): void {
  try {
    const p = prisma.promotionApplication?.updateMany?.({ where: { urlKey, status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } }, data: { clicks: { increment: 1 } } });
    p?.catch?.(() => {});
  } catch { /* promotion counters are best-effort */ }
}

const EVENT_LABEL: Record<string, string> = {
  submitted: 'Application sent', approved: 'Approved', rejected: 'Not approved', payment_started: 'Payment started', payment_failed: 'Payment did not go through',
  payment_expired: 'Payment request expired', paid: 'Payment received', activated: 'Promotion live', completed: 'Promotion finished', suspended: 'Paused', resumed: 'Resumed',
  extended: 'Extended', cancelled: 'Cancelled', lapsed: 'Payment window closed', reminder: 'Reminder sent', note: 'Note',
};

export const serializeEvent = (e: any, admin = false) => ({ id: e.id, type: e.type, label: EVENT_LABEL[e.type] ?? e.type, actor: admin ? e.actor : e.actor === 'applicant' ? 'you' : e.actor === 'system' ? 'Piitrade' : 'Piitrade team', detail: e.detail, internal: !!e.internal, createdAt: e.createdAt });

export const serializePackage = (p: any) => ({ id: p.id, name: p.name, description: p.description, durationDays: p.durationDays, feeUgx: p.feeUgx, pointsCost: p.pointsCost, active: p.active, sortOrder: p.sortOrder });

export function serializeApplication(a: any) {
  return {
    id: a.id,
    ref: a.ref,
    status: a.status as PromotionStatus,
    title: a.title,
    description: a.description,
    productUrl: a.productUrl,
    shop: a.site ? { name: a.site.name, slug: a.site.slug } : null,
    package: a.package ? serializePackage(a.package) : null,
    feeUgx: a.feeUgx,
    pointsCost: a.pointsCost,
    payBy: a.payBy,
    paidWith: a.paidWith,
    paidAt: a.paidAt,
    startsAt: a.startsAt,
    endsAt: a.endsAt,
    reviewNote: a.reviewNote,
    clicks: a.clicks,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
}
