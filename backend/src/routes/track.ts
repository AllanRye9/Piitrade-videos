import express, { Router, Request, Response } from 'express';
import { trackLimiter } from '../middleware/rateLimit';
import { countryFrom, parseUserAgent, record, validId, IncomingEvent } from '../lib/tracking';

/**
 * POST /api/track — visitor and behaviour pings from the website. Sent as text/plain (a "simple" request, so the
 * browser needs no CORS pre-flight and can still deliver it while the page is closing). Always answers 204: tracking
 * must never produce an error a visitor can see.
 */
const router = Router();

router.post('/', trackLimiter, express.text({ type: ['text/plain', 'application/json'], limit: '16kb' }), async (req: Request, res: Response) => {
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    const client = parseUserAgent(String(req.header('user-agent') || ''));
    if (!client.bot && body && validId(body.v) && validId(body.s) && Array.isArray(body.events)) {
      await record({ visitorId: body.v, visitId: body.s, events: body.events as IncomingEvent[], client, country: countryFrom(req.headers) });
    }
  } catch {
    /* malformed ping: ignore */
  }
  res.status(204).end();
});

export default router;
