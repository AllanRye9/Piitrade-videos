import { Router, Response } from 'express';
import { prisma } from '../../db';
import { HttpError } from '../../lib/core/httpError';
import { audit } from '../../lib/core/audit';
import { parsePage, pageMeta } from '../../lib/core/pagination';
import { AuthedRequest, requirePermission } from '../../middleware/requireAdmin';
import { cancelPayment, markReceived, resolveFollowUp, serializePayment, syncPayment } from '../../lib/rewards/payments';
import { handlesFor } from '../../lib/rewards/points';
import { availableProviders, callbackToken, getProvider, normalizeUgMsisdn } from '../../lib/momo';

const router = Router();
const view = requirePermission('payments.view');
const manage = requirePermission('payments.manage');
const DAY = 86_400_000;
const canSeePhone = (req: AuthedRequest) => req.admin!.permissions.includes('payments.manage');

function filters(req: AuthedRequest): any {
  const q = req.query;
  const where: any = {};
  if (typeof q.status === 'string' && q.status) where.status = q.status;
  if (typeof q.provider === 'string' && q.provider) where.provider = q.provider;
  if (q.followUp === '1') { where.NOT = { followUp: '' }; where.followUpResolvedAt = null; }
  const from = typeof q.from === 'string' ? new Date(q.from) : null;
  const to = typeof q.to === 'string' ? new Date(q.to) : null;
  if ((from && !isNaN(+from)) || (to && !isNaN(+to))) {
    where.createdAt = {};
    if (from && !isNaN(+from)) where.createdAt.gte = from;
    if (to && !isNaN(+to)) where.createdAt.lte = new Date(+to + DAY - 1);
  }
  const text = typeof q.q === 'string' ? q.q.trim() : '';
  if (text) {
    const phone = normalizeUgMsisdn(text);
    where.OR = [{ ref: { contains: text.toUpperCase() } }, { providerRef: { contains: text } }, ...(phone ? [{ msisdn: phone }] : [])];
  }
  return where;
}

async function decorate(rows: any[], req: AuthedRequest) {
  const apps: any[] = await prisma.promotionApplication.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.applicationId))] } }, select: { id: true, ref: true, title: true, status: true } });
  const byApp = new Map(apps.map((a) => [a.id, a]));
  const handles = await handlesFor(rows.map((r) => r.sessionId));
  return rows.map((p) => ({ ...serializePayment(p, { admin: canSeePhone(req) }), application: byApp.get(p.applicationId) ?? null, payer: { handle: handles.get(p.sessionId) ?? null } }));
}

// GET /api/admin/payments/setup — is each network connected, and the callback address to register with Airtel.
router.get('/setup', manage, (_req: AuthedRequest, res: Response) => {
  const base = (process.env.PUBLIC_API_URL || '').replace(/\/+$/, '');
  res.json({
    mtn: { configured: !!getProvider('mtn')?.isConfigured() },
    airtel: { configured: !!getProvider('airtel')?.isConfigured() },
    mock: !!getProvider('mock')?.isConfigured(),
    offered: availableProviders(),
    publicApiUrl: base || null,
    airtelCallbackUrl: base.startsWith('https://') ? `${base}/api/payments/callback/airtel/${callbackToken('airtel')}` : null,
  });
});

// GET /api/admin/payments/summary — the numbers finance wants first.
router.get('/summary', view, async (_req: AuthedRequest, res: Response) => {
  const now = Date.now();
  const since = (d: number) => new Date(now - d * DAY);
  const startOfDay = new Date(); startOfDay.setUTCHours(0, 0, 0, 0);
  const ok = (from: Date) => prisma.momoPayment.aggregate({ where: { status: 'successful', settledAt: { gte: from } }, _sum: { amountUgx: true }, _count: { _all: true } });
  const [today, d7, d30, byStatus, byProvider, open, followUps] = await Promise.all([
    ok(startOfDay), ok(since(7)), ok(since(30)),
    prisma.momoPayment.groupBy({ by: ['status'], where: { createdAt: { gte: since(30) } }, _count: { _all: true } }),
    prisma.momoPayment.groupBy({ by: ['provider'], where: { status: 'successful', settledAt: { gte: since(30) } }, _sum: { amountUgx: true }, _count: { _all: true } }),
    prisma.momoPayment.count({ where: { status: { in: ['initiated', 'pending'] } } }),
    prisma.momoPayment.count({ where: { NOT: { followUp: '' }, followUpResolvedAt: null } }),
  ]);
  const n = (s: string) => byStatus.find((x: any) => x.status === s)?._count._all ?? 0;
  const finished = n('successful') + n('failed') + n('expired');
  const pack = (a: any) => ({ amountUgx: a._sum.amountUgx ?? 0, count: a._count._all });
  res.json({
    collected: { today: pack(today), last7Days: pack(d7), last30Days: pack(d30) },
    successRate30d: finished ? Math.round((n('successful') / finished) * 100) : null,
    byProvider: byProvider.map((p: any) => ({ provider: p.provider, amountUgx: p._sum.amountUgx ?? 0, count: p._count._all })),
    byStatus30d: Object.fromEntries(byStatus.map((s: any) => [s.status, s._count._all])),
    waiting: open,
    needsFollowUp: followUps,
  });
});

const csv = (v: unknown) => { const s = String(v ?? ''); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s; };

// GET /api/admin/payments/export.csv — same filters as the list; for reconciliation against the provider statements.
router.get('/export.csv', view, async (req: AuthedRequest, res: Response) => {
  const rows = await prisma.momoPayment.findMany({ where: filters(req), orderBy: { createdAt: 'desc' }, take: 5000 });
  const list = await decorate(rows, req);
  const head = ['Reference', 'Created', 'Settled', 'Provider', 'Phone', 'Amount (UGX)', 'Status', 'Provider reference', 'Manual', 'Application', 'Payer', 'Failure reason', 'Follow-up'];
  const lines = list.map((p) => [p.ref, p.createdAt.toISOString(), p.settledAt ? p.settledAt.toISOString() : '', p.provider, p.phone, p.amountUgx, p.status, p.providerRef ?? '', p.manual ? 'yes' : '', p.application?.ref ?? '', p.payer.handle ? `@${p.payer.handle}` : '', p.failureReason, p.followUp].map(csv).join(','));
  audit(req, 'payment.export', 'payment', null, `${list.length} rows`);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="piitrade-payments-${new Date().toISOString().slice(0, 10)}.csv"` });
  res.send([head.map(csv).join(','), ...lines].join('\r\n'));
});

// GET /api/admin/payments?status=&provider=&q=&from=&to=&followUp=1&page=&limit=
router.get('/', view, async (req: AuthedRequest, res: Response) => {
  const { page, limit, skip, take } = parsePage(req, 25);
  const where = filters(req);
  const [rows, total] = await Promise.all([prisma.momoPayment.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }), prisma.momoPayment.count({ where })]);
  res.json({ payments: await decorate(rows, req), ...pageMeta(page, limit, total) });
});

// GET /api/admin/payments/:id — with the full event trail (our request, callbacks, status checks, admin actions).
router.get('/:id', view, async (req: AuthedRequest, res: Response) => {
  const p = await prisma.momoPayment.findUnique({ where: { id: req.params.id } });
  if (!p) throw new HttpError(404, 'Payment not found');
  const events = await prisma.momoPaymentEvent.findMany({ where: { paymentId: p.id }, orderBy: { createdAt: 'asc' } });
  const [one] = await decorate([p], req);
  res.json({ payment: one, events: events.map((e: any) => ({ id: e.id, type: e.type, actor: e.actor, detail: e.detail, createdAt: e.createdAt })) });
});

// POST /api/admin/payments/:id/recheck — ask MTN/Airtel right now.
router.post('/:id/recheck', manage, async (req: AuthedRequest, res: Response) => {
  const p = await syncPayment(req.params.id, { log: true, actor: req.admin!.email });
  audit(req, 'payment.recheck', 'payment', req.params.id, p?.status);
  res.json({ status: p?.status });
});

// POST /api/admin/payments/:id/mark-received { providerRef?, note } — the money is in the account but the provider never told us.
router.post('/:id/mark-received', manage, async (req: AuthedRequest, res: Response) => {
  await markReceived(req.params.id, req.admin!.email, req.body ?? {});
  audit(req, 'payment.mark_received', 'payment', req.params.id, String(req.body?.note ?? '').slice(0, 200));
  res.json({ ok: true });
});

router.post('/:id/cancel', manage, async (req: AuthedRequest, res: Response) => {
  await cancelPayment(req.params.id, req.admin!.email, req.body?.note);
  audit(req, 'payment.cancel', 'payment', req.params.id);
  res.json({ ok: true });
});

router.post('/:id/resolve', manage, async (req: AuthedRequest, res: Response) => {
  await resolveFollowUp(req.params.id, req.admin!.email, req.body?.note);
  audit(req, 'payment.resolve_follow_up', 'payment', req.params.id);
  res.json({ ok: true });
});

export default router;
