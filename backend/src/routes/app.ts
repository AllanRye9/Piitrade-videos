import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { prisma } from '../db';
import { APPS_DIR } from '../paths';
import { HttpError } from '../lib/core/httpError';

/**
 * Public side of the mobile app releases (managed in Admin → Mobile app).
 *   GET /api/app/latest         what the website's pop-up and the in-app update prompt need
 *   GET /api/app/download/:id   the APK itself ("latest" or a release id); counts the download
 */
const router = Router();
export const APK_MIME = 'application/vnd.android.package-archive';

let latestCache: { at: number; value: PublicRelease | null } | null = null;
export interface PublicRelease {
  id: string;
  version: string;
  size: number;
  notes: string;
  mandatory: boolean;
  sha256: string;
  url: string;
  releasedAt: string;
}

export async function getLatestRelease(): Promise<PublicRelease | null> {
  if (latestCache && Date.now() - latestCache.at < 20_000) return latestCache.value;
  let value: PublicRelease | null = null;
  try {
    const r = await prisma.appRelease.findFirst({ where: { platform: 'android', published: true, isLatest: true } });
    if (r) value = { id: r.id, version: r.version, size: r.size, notes: r.notes, mandatory: r.mandatory, sha256: r.sha256, url: '/api/app/download/latest', releasedAt: r.createdAt.toISOString() };
  } catch (err) {
    console.error('could not load the latest app release', err);
  }
  latestCache = { at: Date.now(), value };
  return value;
}
export const clearReleaseCache = () => {
  latestCache = null;
};

router.get('/latest', async (_req: Request, res: Response) => {
  res.set('Cache-Control', 'public, max-age=30');
  const latest = await getLatestRelease();
  res.json({ available: !!latest, release: latest });
});

async function sendRelease(req: Request, res: Response, id: string) {
  const release =
    id === 'latest'
      ? await prisma.appRelease.findFirst({ where: { platform: 'android', published: true, isLatest: true } })
      : await prisma.appRelease.findFirst({ where: { id, published: true } });
  if (!release) throw new HttpError(404, 'This download is not available.');

  // A resumed or probing request is not a new download: count only whole-file GETs.
  const range = req.header('range');
  if (req.method === 'GET' && (!range || /^bytes=0-/.test(range))) {
    prisma.appRelease.update({ where: { id: release.id }, data: { downloads: { increment: 1 } } }).catch(() => {});
  }
  const niceName = `piitrade-videos-${release.version}.apk`;
  if (/^https?:\/\//i.test(release.filename)) {
    res.redirect(302, release.filename);
    return;
  }
  const file = path.join(APPS_DIR, path.basename(release.filename));
  if (!fs.existsSync(file)) throw new HttpError(404, 'This download is not available right now.');
  res.set('Content-Type', APK_MIME);
  res.set('Cache-Control', 'public, max-age=300');
  res.download(file, niceName);
}

router.get('/download/:id', (req: Request, res: Response) => sendRelease(req, res, req.params.id));

/** A short, memorable link to share: /app.apk always gives the latest published app. */
export const apkAliasRouter = Router();
apkAliasRouter.get('/app.apk', (req: Request, res: Response) => sendRelease(req, res, 'latest'));

export default router;
