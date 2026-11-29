import { Router, Request, Response } from 'express';
import { prisma } from '../db';
import { HttpError } from '../lib/core/httpError';
import { requireAccount } from '../middleware/requireAccount';
import { writeLimiter } from '../middleware/rateLimit';
import { getSessionId } from './videos';
import { getSettings } from '../lib/core/settings';
import { availableProviders, guessNetwork, normalizeUgMsisdn } from '../lib/momo';
import { activePromotions, cancelByApplicant, createApplication, payWithPoints, serializeApplication, serializeEvent, serializePackage } from '../lib/rewards/promotions';
import { serializePayment, startMomoPayment, syncPayment } from '../lib/rewards/payments';
import { getBalance, releaseDuePoints } from '../lib/rewards/points';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const router = Router();

const refreshLimiter = rateLimit({
  windowMs: 60_000, limit: 30, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.header('x-session-id')?.trim() || (req.ip ? ipKeyGenerator(req.ip) : 'unknown'),
  message: { error: 'Too many requests — please wait a moment.' },
});

// GET /api/promotions/config — public: packages, how people can pay, and the points rules.
router.get('/config', async (_req: Request, res: Response) => {
  const s = await getSettings();
  const packages = await prisma.promotionPackage.findMany({ where: { active: true }, orderBy: [{ sortOrder: 'asc' }, { durationDays: 'asc' }] });
  const live = availableProviders();
  res.set('Cache-Control', 'public, max-age=30');
  res.json({
    enabled: s.promotions.enabled,
    packages: packages.map(serializePackage),
    networks: { mtn: s.promotions.mtn && live.includes('mtn'), airtel: s.promotions.airtel && live.includes('airtel') },
    points: { enabled: s.rewards.enabled && s.promotions.allowPoints, redeemThreshold: s.rewards.redeemThreshold },
    payWindowHours: s.promotions.payWindowHours,
  });
});

// GET /api/promotions/active — public: promotions that are live right now.
router.get('/active', async (_req: Request, res: Response) => {
  const rows = await activePromotions();
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ promotions: rows.map((a: any) => ({ id: a.id, title: a.title, description: a.description, url: a.productUrl, shop: a.site?.name ?? null, endsAt: a.endsAt })) });
});

// GET /api/promotions/phone-hint?phone= — which network a number most likely belongs to (a form hint only).
router.get('/phone-hint', (req: Request, res: Response) => {
  const n = normalizeUgMsisdn(req.query.phone);
  res.json({ valid: !!n, network: n ? guessNetwork(n) : null });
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
  const [events, payments, balance, s] = await Promise.all([
    prisma.promotionEvent.findMany({ where: { applicationId: id, internal: false }, orderBy: { createdAt: 'asc' } }),
    prisma.momoPayment.findMany({ where: { applicationId: id }, orderBy: { createdAt: 'desc' }, take: 10 }),
    (async () => { await releaseDuePoints(prisma, sessionId); return getBalance(prisma, sessionId); })(),
    getSettings(),
  ]);
  const canPayWithPoints = a.status === 'approved' && s.rewards.enabled && s.promotions.allowPoints && a.pointsCost > 0 && balance.available >= Math.max(a.pointsCost, s.rewards.redeemThreshold);
  return {
    application: serializeApplication(a),
    events: events.map((e: any) => serializeEvent(e)),
    payments: payments.map((p: any) => serializePayment(p)),
    points: { available: balance.available, redeemThreshold: s.rewards.redeemThreshold, canPay: canPayWithPoints },
  };
}

// POST /api/promotions { productUrl, title, description?, packageId }
router.post('/', writeLimiter, async (req: Request, res: Response) => {
  const app = await createApplication(getSessionId(req), req.body ?? {});
  res.status(201).json(await detail(app.id, getSessionId(req)));
});

// GET /api/promotions/:id — one application with its follow-up trail and payment attempts.
router.get('/:id', async (req: Request, res: Response) => {
  res.json(await detail(req.params.id, getSessionId(req)));
});

// POST /api/promotions/:id/cancel
router.post('/:id/cancel', writeLimiter, async (req: Request, res: Response) => {
  await cancelByApplicant(req.params.id, getSessionId(req));
  res.json(await detail(req.params.id, getSessionId(req)));
});

// POST /api/promotions/:id/pay/momo { network: 'mtn' | 'airtel', phone }
router.post('/:id/pay/momo', writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const r = await startMomoPayment({ sessionId, applicationId: req.params.id, network: req.body?.network, phone: req.body?.phone });
  res.status(202).json({ ...(await detail(req.params.id, sessionId)), payment: serializePayment(r.payment), unconfirmed: !!(r as any).unconfirmed });
});

// POST /api/promotions/:id/pay/points
router.post('/:id/pay/points', writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  await payWithPoints(req.params.id, sessionId);
  res.json(await detail(req.params.id, sessionId));
});

// POST /api/promotions/:id/refresh — "I approved it on my phone": asks the provider now instead of waiting for the next poll.
router.post('/:id/refresh', refreshLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  await loadMine(req.params.id, sessionId);
  const open = await prisma.momoPayment.findFirst({ where: { applicationId: req.params.id, status: { in: ['initiated', 'pending', 'expired'] } }, orderBy: { createdAt: 'desc' } });
  if (open) await syncPayment(open.id, { log: true, actor: 'applicant' });
  res.json(await detail(req.params.id, sessionId));
});

export default router;
