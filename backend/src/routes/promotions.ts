import { Router, Request, Response } from 'express';
import { prisma } from '../db';
import { HttpError } from '../lib/core/httpError';
import { requireAccount } from '../middleware/requireAccount';
import { writeLimiter } from '../middleware/rateLimit';
import { getSessionId } from './videos';
import { getSettings } from '../lib/core/settings';
import { activePromotions, cancelByApplicant, createApplication, payWithPoints, serializeApplication, serializeEvent, serializePackage } from '../lib/rewards/promotions';
import { getBalance, releaseDuePoints } from '../lib/rewards/points';

const router = Router();

// GET /api/promotions/config — public: packages (priced in points) and the points rules.
router.get('/config', async (_req: Request, res: Response) => {
  const s = await getSettings();
  const packages = await prisma.promotionPackage.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { durationDays: 'asc' }] });
  res.set('Cache-Control', 'public, max-age=30');
  res.json({
    enabled: s.promotions.enabled,
    packages: packages.map(serializePackage),
    points: { enabled: s.rewards.enabled, redeemThreshold: s.rewards.redeemThreshold },
    payWindowHours: s.promotions.payWindowHours,
  });
});

// GET /api/promotions/active — public: promotions that are live right now.
router.get('/active', async (_req: Request, res: Response) => {
  const rows = await activePromotions();
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ promotions: rows.map((a: any) => ({ id: a.id, title: a.title, description: a.description, url: a.productUrl, shop: a.site?.name ?? null, endsAt: a.endsAt })) });
});

// Everything below is the signed-in applicant's own.
router.use(requireAccount);

// GET /api/promotions — my applications, newest first.
router.get('/', async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const rows = await prisma.promotionApplication.findMany({ where: { sessionId }, orderBy: { createdAt: 'desc' }, take: 50, include: { site: { select: { name: true, slug: true } }, package: true } });
  res.json({ applications: rows.map(serializeApplication) });
});

async function loadMine(id: string, sessionId: string) {
  const a = await prisma.promotionApplication.findUnique({ where: { id }, include: { site: { select: { name: true, slug: true } }, package: true } });
  if (!a || a.sessionId !== sessionId) throw new HttpError(404, 'Application not found');
  return a;
}

async function detail(id: string, sessionId: string) {
  const a = await loadMine(id, sessionId);
  const [events, balance, s] = await Promise.all([
    prisma.promotionEvent.findMany({ where: { applicationId: id, internal: false }, orderBy: { createdAt: 'asc' } }),
    (async () => { await releaseDuePoints(prisma, sessionId); return getBalance(prisma, sessionId); })(),
    getSettings(),
  ]);
  const canPayWithPoints = a.status === 'approved' && s.rewards.enabled && a.pointsCost > 0 && balance.available >= Math.max(a.pointsCost, s.rewards.redeemThreshold);
  return {
    application: serializeApplication(a),
    events: events.map((e: any) => serializeEvent(e)),
    points: { available: balance.available, redeemThreshold: s.rewards.redeemThreshold, canPay: canPayWithPoints },
  };
}

// POST /api/promotions { productUrl, title, description?, packageId }
router.post('/', writeLimiter, async (req: Request, res: Response) => {
  const app = await createApplication(getSessionId(req), req.body ?? {});
  res.status(201).json(await detail(app.id, getSessionId(req)));
});

// GET /api/promotions/:id — one application with its follow-up trail and your points balance.
router.get('/:id', async (req: Request, res: Response) => {
  res.json(await detail(req.params.id, getSessionId(req)));
});

// POST /api/promotions/:id/cancel
router.post('/:id/cancel', writeLimiter, async (req: Request, res: Response) => {
  await cancelByApplicant(req.params.id, getSessionId(req));
  res.json(await detail(req.params.id, getSessionId(req)));
});

// POST /api/promotions/:id/pay/points
router.post('/:id/pay/points', writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  await payWithPoints(req.params.id, sessionId);
  res.json(await detail(req.params.id, sessionId));
});

export default router;
