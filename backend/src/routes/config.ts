import { Router, Request, Response } from 'express';
import { getSettings } from '../lib/core/settings';
import { getLatestRelease } from './app';

/**
 * GET /api/config — what the web and mobile apps need to know at start-up: when to ask guests to sign in,
 * whether the site is in maintenance, the announcement banner, feature switches and the app version policy.
 * Public and cheap (cached server-side and for a short time by clients/CDN); contains nothing private.
 */
const router = Router();

router.get('/', async (_req: Request, res: Response) => {
  const [s, latest] = await Promise.all([getSettings(), getLatestRelease()]);
  // The published APK (Admin → Mobile app) fills the in-app update prompt unless an admin typed their own link/version.
  const app = { ...s.app, latestVersion: s.app.latestVersion || latest?.version || '', updateUrl: s.app.updateUrl || latest?.url || '', download: latest };
  res.set('Cache-Control', 'public, max-age=30');
  res.json({ ...s, app, serverTime: new Date().toISOString() });
});

export default router;
