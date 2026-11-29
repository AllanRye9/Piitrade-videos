import { Router, Request, Response } from 'express';
import { verifyCallbackToken } from '../lib/momo';
import { handleCallback } from '../lib/rewards/payments';
import { prisma } from '../db';
import { postbackLimiter } from '../middleware/rateLimit';

/**
 * Mobile-money provider callbacks. The body is never trusted: a callback only makes us ask the provider for the payment's
 * real status (see lib/rewards/payments.ts). Always answers 200 quickly so the provider stops retrying.
 */
const router = Router();
router.use(postbackLimiter);

// MTN: the callback URL we send with each request already contains the payment id and a token for it.
router.all('/callback/mtn/:paymentId/:token', async (req: Request, res: Response) => {
  if (!['POST', 'PUT'].includes(req.method)) { res.status(405).end(); return; }
  if (!verifyCallbackToken(req.params.paymentId, req.params.token)) { res.status(403).json({ error: 'Invalid callback token' }); return; }
  await handleCallback(req.params.paymentId).catch((err) => console.error('mtn callback failed', err));
  res.json({ ok: true });
});

// Airtel: one callback URL is registered on the developer portal; the body names the transaction (= our payment id).
router.all('/callback/airtel/:token', async (req: Request, res: Response) => {
  if (!['POST', 'PUT'].includes(req.method)) { res.status(405).end(); return; }
  if (!verifyCallbackToken('airtel', req.params.token)) { res.status(403).json({ error: 'Invalid callback token' }); return; }
  const id = req.body?.transaction?.id;
  if (typeof id === 'string' && id.length <= 64) {
    const known = await prisma.momoPayment.findUnique({ where: { id }, select: { id: true } });
    if (known) await handleCallback(id).catch((err) => console.error('airtel callback failed', err));
  }
  res.json({ ok: true });
});

export default router;
