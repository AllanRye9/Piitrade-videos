import { Router, Response } from 'express';
import { prisma } from '../../db';
import { HttpError } from '../../lib/core/httpError';
import { audit } from '../../lib/core/audit';
import { parsePage, pageMeta } from '../../lib/core/pagination';
import { AuthedRequest, requirePermission } from '../../middleware/requireAdmin';
import { adjustPoints, getBalance, handlesFor, releaseDuePoints, releaseEntryNow, reverseEarnEntry, serializeEntry } from '../../lib/rewards/points';
import { notify } from '../../lib/rewards/notify';

const router = Router();
const view = requirePermission('points.view');
const manage = requirePermission('points.manage');

async function sessionFor(handleOrSession: unknown): Promise<string> {
  const v = typeof handleOrSession === 'string' ? handleOrSession.trim().replace(/^@/, '') : '';
  if (!v) throw new HttpError(400, 'Choose a creator');
  const p = await prisma.sessionProfile.findFirst({ where: { OR: [{ handle: v }, { sessionId: v }] }, select: { sessionId: true, userId: true } });
  if (!p || !p.userId) throw new HttpError(404, 'No creator account with that handle');
  return p.sessionId;
}

// GET /api/admin/points/summary — points in circulation.
router.get('/summary', view, async (_req: AuthedRequest, res: Response) => {
  await releaseDuePoints(prisma);
  const rows: any = await prisma.pointEntry.groupBy({ by: ['kind', 'status'], _sum: { points: true }, _count: { _all: true } });
  const sum = (f: (r: any) => boolean) => rows.filter(f).reduce((n: number, r: any) => n + (r._sum.points ?? 0), 0);
  const since = new Date(Date.now() - 30 * 86_400_000);
  const [holders, earned30] = await Promise.all([
    prisma.pointEntry.groupBy({ by: ['sessionId'], where: { status: { in: ['available', 'posted'] } }, _sum: { points: true }, having: { points: { _sum: { gt: 0 } } } }),
    prisma.pointEntry.aggregate({ where: { kind: 'earn', status: { not: 'void' }, createdAt: { gte: since } }, _sum: { points: true } }),
  ]);
  res.json({
    outstanding: sum((r) => r.status === 'available' || r.status === 'posted'),
    pending: sum((r) => r.status === 'pending'),
    issued: sum((r) => r.kind === 'earn' && r.status !== 'void') + sum((r) => r.kind === 'reversal'),
    spent: -sum((r) => r.kind === 'spend') - sum((r) => r.kind === 'refund'),
    earnedLast30Days: earned30._sum.points ?? 0,
    holders: holders.length,
  });
});

// GET /api/admin/points/holders?q= — who holds how many points.
router.get('/holders', view, async (req: AuthedRequest, res: Response) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '') : '';
  let sessionIds: string[] | undefined;
  if (q) {
    const ps = await prisma.sessionProfile.findMany({ where: { handle: { contains: q, mode: 'insensitive' } }, select: { sessionId: true }, take: 100 });
    const ids: string[] = ps.map((p: any) => p.sessionId);
    if (!ids.length) { res.json({ holders: [] }); return; }
    sessionIds = ids;
  }
  const rows: any = await prisma.pointEntry.groupBy({
    by: ['sessionId'],
    where: { status: { in: ['available', 'posted'] }, ...(sessionIds ? { sessionId: { in: sessionIds } } : {}) },
    _sum: { points: true },
    orderBy: { _sum: { points: 'desc' } },
    take: 100,
  });
  const handles = await handlesFor(rows.map((r: any) => r.sessionId));
  const pend: any = await prisma.pointEntry.groupBy({ by: ['sessionId'], where: { status: 'pending', sessionId: { in: rows.map((r: any) => r.sessionId) } }, _sum: { points: true } });
  const pm = new Map<string, number>(pend.map((p: any) => [p.sessionId as string, (p._sum.points ?? 0) as number]));
  res.json({ holders: rows.map((r: any) => ({ sessionId: r.sessionId, handle: handles.get(r.sessionId) ?? null, available: r._sum.points ?? 0, pending: pm.get(r.sessionId) ?? 0 })) });
});

// GET /api/admin/points/ledger?kind=&status=&q=&page=&limit=
router.get('/ledger', view, async (req: AuthedRequest, res: Response) => {
  const { page, limit, skip, take } = parsePage(req, 25);
  const where: any = {};
  if (typeof req.query.kind === 'string' && req.query.kind) where.kind = req.query.kind;
  if (typeof req.query.status === 'string' && req.query.status) where.status = req.query.status;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().replace(/^@/, '') : '';
  if (q) {
    const ps = await prisma.sessionProfile.findMany({ where: { handle: { contains: q, mode: 'insensitive' } }, select: { sessionId: true }, take: 100 });
    where.sessionId = { in: ps.map((p: any) => p.sessionId) };
  }
  const [rows, total] = await Promise.all([prisma.pointEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take }), prisma.pointEntry.count({ where })]);
  const handles = await handlesFor(rows.map((r: any) => r.sessionId));
  res.json({ entries: rows.map((e: any) => ({ ...serializeEntry(e), creator: handles.get(e.sessionId) ?? null, adminEmail: e.adminEmail ?? null })), ...pageMeta(page, limit, total) });
});

// GET /api/admin/points/creators/:handle — one creator's balance.
router.get('/creators/:handle', view, async (req: AuthedRequest, res: Response) => {
  const sessionId = await sessionFor(req.params.handle);
  await releaseDuePoints(prisma, sessionId);
  res.json({ handle: req.params.handle, balance: await getBalance(prisma, sessionId) });
});

// POST /api/admin/points/adjust { handle, points, note }
router.post('/adjust', manage, async (req: AuthedRequest, res: Response) => {
  const sessionId = await sessionFor(req.body?.handle);
  const entry = await prisma.$transaction((tx: any) => adjustPoints(tx, { sessionId, points: Number(req.body?.points), note: String(req.body?.note ?? ''), adminEmail: req.admin!.email }));
  audit(req, 'points.adjust', 'creator', sessionId, `${entry.points > 0 ? '+' : ''}${entry.points}: ${entry.note}`);
  await notify(sessionId, 'points', `${entry.points > 0 ? `${entry.points} points were added` : `${-entry.points} points were removed`} by the Piitrade team: ${entry.note}`);
  res.status(201).json({ entry: serializeEntry(entry) });
});

// POST /api/admin/points/entries/:id/release — end the hold on one earn line early.
router.post('/entries/:id/release', manage, async (req: AuthedRequest, res: Response) => {
  if (!(await releaseEntryNow(prisma, req.params.id))) throw new HttpError(409, 'Only earned points that are still on hold can be released.');
  audit(req, 'points.release', 'pointEntry', req.params.id);
  res.json({ ok: true });
});

// POST /api/admin/points/entries/:id/reverse { note } — cancel earned points (e.g. a fraudulent or refunded sale).
router.post('/entries/:id/reverse', manage, async (req: AuthedRequest, res: Response) => {
  const note = String(req.body?.note ?? '').trim();
  if (note.length < 3) throw new HttpError(400, 'A reason is required');
  const r = await prisma.$transaction((tx: any) => reverseEarnEntry(tx, req.params.id, note, req.admin!.email));
  audit(req, 'points.reverse', 'pointEntry', req.params.id, note);
  res.json(r);
});

export default router;
