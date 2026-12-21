import { Router, Request, Response } from 'express';
import { prisma } from '../db';
import { requireAccount } from '../middleware/requireAccount';
import { getSessionId } from './videos';
import { getSettings } from '../lib/core/settings';
import { getBalance, releaseDuePoints, serializeEntry } from '../lib/rewards/points';
import { checkIn, checkInState } from '../lib/rewards/checkin';

const router = Router();

// GET /api/points?limit=&cursor= — this creator's balance, the rules that apply, and their ledger (newest first).
router.get('/', requireAccount, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const s = await getSettings();
  await releaseDuePoints(prisma, sessionId);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;
  const [balance, state, rows] = await Promise.all([
    getBalance(prisma, sessionId),
    checkInState(sessionId, { ...s.checkIn, enabled: s.checkIn.enabled && s.rewards.enabled }),
    prisma.pointEntry.findMany({ where: { sessionId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) }),
  ]);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  res.json({
    enabled: s.rewards.enabled,
    balance,
    rules: { redeemThreshold: s.rewards.redeemThreshold, holdDays: s.rewards.holdDays, minPointsPerSale: s.rewards.minPointsPerSale, unitsPerPoint: s.rewards.unitsPerPoint },
    canRedeem: balance.available >= s.rewards.redeemThreshold,
    checkIn: state,
    entries: page.map(serializeEntry),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  });
});

// GET /api/points/check-in — today's state: done or not, the streak, and what checking in would earn.
router.get('/check-in', requireAccount, async (req: Request, res: Response) => {
  const s = await getSettings();
  res.json(await checkInState(getSessionId(req), { ...s.checkIn, enabled: s.checkIn.enabled && s.rewards.enabled }));
});

// POST /api/points/check-in — claim today's points (once per Kampala day).
router.post('/check-in', requireAccount, async (req: Request, res: Response) => {
  const s = await getSettings();
  const { entry, state } = await checkIn(getSessionId(req), { ...s.checkIn, enabled: s.checkIn.enabled && s.rewards.enabled });
  res.status(201).json({ earned: entry.points, note: entry.note, state });
});

export default router;
