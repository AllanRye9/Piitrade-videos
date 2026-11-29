import { Router, Request, Response } from 'express';
import { prisma } from '../db';
import { requireAccount } from '../middleware/requireAccount';
import { getSessionId } from './videos';
import { getSettings } from '../lib/core/settings';
import { getBalance, releaseDuePoints, serializeEntry } from '../lib/rewards/points';

const router = Router();

// GET /api/points?limit=&cursor= — this creator's balance, the rules that apply, and their ledger (newest first).
router.get('/', requireAccount, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const s = await getSettings();
  await releaseDuePoints(prisma, sessionId);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
  const cursor = typeof req.query.cursor === 'string' && req.query.cursor ? req.query.cursor : undefined;
  const [balance, rows] = await Promise.all([
    getBalance(prisma, sessionId),
    prisma.pointEntry.findMany({ where: { sessionId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) }),
  ]);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  res.json({
    enabled: s.rewards.enabled,
    balance,
    rules: { redeemThreshold: s.rewards.redeemThreshold, holdDays: s.rewards.holdDays, minPointsPerSale: s.rewards.minPointsPerSale, unitsPerPoint: s.rewards.unitsPerPoint },
    canRedeem: balance.available >= s.rewards.redeemThreshold,
    entries: page.map(serializeEntry),
    nextCursor: hasMore ? page[page.length - 1].id : null,
  });
});

export default router;
