import { Router, Response } from 'express';
import { prisma } from '../../db';
import { HttpError } from '../../lib/core/httpError';
import { audit } from '../../lib/core/audit';
import { parsePage, pageMeta } from '../../lib/core/pagination';
import { AuthedRequest, requirePermission } from '../../middleware/requireAdmin';
import { addNote, adminCancel, approve, extend, reject, resume, serializeApplication, serializeEvent, serializePackage, STATUSES, suspend } from '../../lib/rewards/promotions';
import { serializePayment } from '../../lib/rewards/payments';
import { handlesFor } from '../../lib/rewards/points';

const router = Router();
const view = requirePermission('promotions.view');
const manage = requirePermission('promotions.manage');
const who = (req: AuthedRequest) => req.admin!.email;

async function applicantOf(sessionId: string) {
  const p = await prisma.sessionProfile.findUnique({ where: { sessionId }, select: { handle: true, displayName: true } });
  return { handle: p?.handle ?? null, displayName: p?.displayName ?? null };
}

// ---- packages (declared first so "/packages" is not read as an application id)
router.get('/packages', view, async (_req: AuthedRequest, res: Response) => {
  const rows = await prisma.promotionPackage.findMany({ orderBy: [{ sortOrder: 'asc' }, { durationDays: 'asc' }] });
  const counts = await prisma.promotionApplication.groupBy({ by: ['packageId'], _count: { _all: true } });
  const c = new Map<string, number>(counts.map((x: any) => [x.packageId as string, x._count._all as number]));
  res.json({ packages: rows.map((p: any) => ({ ...serializePackage(p), applications: c.get(p.id) ?? 0 })) });
});

function cleanPackage(b: any, partial: boolean) {
  const d: Record<string, unknown> = {};
  const int = (v: unknown, f: string, min: number, max: number) => {
    const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${f} must be a whole number between ${min} and ${max}`);
    return n;
  };
  if (!partial || b.name !== undefined) {
    const name = String(b.name ?? '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, 'A package name is required');
    d.name = name;
  }
  if (b.description !== undefined) d.description = String(b.description).trim().slice(0, 200);
  if (!partial || b.durationDays !== undefined) d.durationDays = int(b.durationDays, 'Duration (days)', 1, 365);
  if (!partial || b.feeUgx !== undefined) d.feeUgx = int(b.feeUgx, 'Fee (UGX)', 0, 100_000_000);
  if (b.pointsCost !== undefined) d.pointsCost = int(b.pointsCost, 'Points price', 0, 1_000_000);
  if (b.sortOrder !== undefined) d.sortOrder = int(b.sortOrder, 'Order', 0, 1000);
  if (b.active !== undefined) d.active = !!b.active;
  return d;
}

router.post('/packages', manage, async (req: AuthedRequest, res: Response) => {
  const p = await prisma.promotionPackage.create({ data: cleanPackage(req.body ?? {}, false) as any });
  audit(req, 'promotion.package.create', 'promotionPackage', p.id, p.name);
  res.status(201).json({ package: serializePackage(p) });
});

router.patch('/packages/:id', manage, async (req: AuthedRequest, res: Response) => {
  const exists = await prisma.promotionPackage.findUnique({ where: { id: req.params.id } });
  if (!exists) throw new HttpError(404, 'Package not found');
  const p = await prisma.promotionPackage.update({ where: { id: req.params.id }, data: cleanPackage(req.body ?? {}, true) as any });
  audit(req, 'promotion.package.update', 'promotionPackage', p.id, p.name);
  res.json({ package: serializePackage(p) });
});

router.delete('/packages/:id', manage, async (req: AuthedRequest, res: Response) => {
  const used = await prisma.promotionApplication.count({ where: { packageId: req.params.id } });
  if (used) throw new HttpError(409, 'This package has applications. Switch it off instead of deleting it.');
  await prisma.promotionPackage.delete({ where: { id: req.params.id } });
  audit(req, 'promotion.package.delete', 'promotionPackage', req.params.id);
  res.status(204).end();
});

// ---- applications
// GET /api/admin/promotions?status=&q=&page=&limit=
router.get('/', view, async (req: AuthedRequest, res: Response) => {
  const { page, limit, skip, take } = parsePage(req, 20);
  const status = typeof req.query.status === 'string' && (STATUSES as readonly string[]).includes(req.query.status) ? req.query.status : undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const where: any = { ...(status ? { status } : {}) };
  if (q) {
    const profiles = await prisma.sessionProfile.findMany({ where: { handle: { contains: q.replace(/^@/, ''), mode: 'insensitive' } }, select: { sessionId: true }, take: 50 });
    where.OR = [{ ref: { contains: q.toUpperCase() } }, { title: { contains: q, mode: 'insensitive' } }, ...(profiles.length ? [{ sessionId: { in: profiles.map((p: any) => p.sessionId) } }] : [])];
  }
  const [rows, total, grouped] = await Promise.all([
    prisma.promotionApplication.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, include: { site: { select: { name: true, slug: true } }, package: true } }),
    prisma.promotionApplication.count({ where }),
    prisma.promotionApplication.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const handles = await handlesFor(rows.map((r: any) => r.sessionId));
  res.json({
    applications: rows.map((a: any) => ({ ...serializeApplication(a), applicant: { handle: handles.get(a.sessionId) ?? null } })),
    counts: Object.fromEntries(grouped.map((g: any) => [g.status, g._count._all])),
    ...pageMeta(page, limit, total),
  });
});

// GET /api/admin/promotions/:id — everything, including internal notes and full payment details.
router.get('/:id', view, async (req: AuthedRequest, res: Response) => {
  const a = await prisma.promotionApplication.findUnique({ where: { id: req.params.id }, include: { site: { select: { name: true, slug: true } }, package: true } });
  if (!a) throw new HttpError(404, 'Application not found');
  const [events, payments, applicant] = await Promise.all([
    prisma.promotionEvent.findMany({ where: { applicationId: a.id }, orderBy: { createdAt: 'asc' } }),
    prisma.momoPayment.findMany({ where: { applicationId: a.id }, orderBy: { createdAt: 'desc' } }),
    applicantOf(a.sessionId),
  ]);
  const full = req.admin!.permissions.includes('payments.manage');
  res.json({ application: { ...serializeApplication(a), applicant }, events: events.map((e: any) => serializeEvent(e, true)), payments: payments.map((p: any) => serializePayment(p, { admin: full })) });
});

const act = (name: string, run: (req: AuthedRequest) => Promise<any>, detail?: (req: AuthedRequest) => string) =>
  router.post(`/:id/${name}`, manage, async (req: AuthedRequest, res: Response) => {
    const a = await run(req);
    audit(req, `promotion.${name}`, 'promotion', req.params.id, detail ? detail(req) : a?.ref);
    res.json({ application: serializeApplication(a) });
  });

act('approve', (r) => approve(r.params.id, who(r), r.body ?? {}));
act('reject', (r) => reject(r.params.id, who(r), r.body?.reason));
act('suspend', (r) => suspend(r.params.id, who(r), r.body?.reason));
act('resume', (r) => resume(r.params.id, who(r)));
act('extend', (r) => extend(r.params.id, who(r), r.body?.days, r.body?.note), (r) => `+${r.body?.days} days`);
act('cancel', (r) => adminCancel(r.params.id, who(r), { refund: !!r.body?.refund, note: r.body?.note }));

router.post('/:id/note', manage, async (req: AuthedRequest, res: Response) => {
  await addNote(req.params.id, who(req), req.body?.text, !!req.body?.visibleToApplicant);
  res.status(201).json({ ok: true });
});

export default router;
