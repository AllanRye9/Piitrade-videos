import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { randomUUID as uuid } from 'crypto';
import { prisma } from '../../db';
import { AuthedRequest, requirePermission } from '../../middleware/requireAdmin';
import { HttpError } from '../../lib/core/httpError';
import { audit } from '../../lib/core/audit';
import { deleteFromR2ByUrl, uploadToR2 } from '../../lib/core/r2';
import { compareVersions } from '../../lib/core/settings';
import { APPS_DIR } from '../../paths';
import { assemble, createStage, discardStage, loadStage, receivedChunks, writeChunk } from '../../lib/uploads/staging';
import { clearReleaseCache } from '../app';

const router = Router();
const MAX_APK_BYTES = (Number(process.env.APK_MAX_MB) || 400) * 1024 * 1024;
const owner = (req: AuthedRequest) => `admin:${req.admin!.id}`;

function serialize(r: any) {
  return {
    id: r.id,
    platform: r.platform,
    version: r.version,
    notes: r.notes,
    fileName: r.fileName,
    size: r.size,
    sha256: r.sha256,
    published: r.published,
    isLatest: r.isLatest,
    mandatory: r.mandatory,
    downloads: r.downloads,
    uploadedBy: r.uploadedBy,
    createdAt: r.createdAt,
    downloadUrl: `/api/app/download/${r.id}`,
  };
}

router.get('/', requirePermission('app.view'), async (_req: Request, res: Response) => {
  const rows = await prisma.appRelease.findMany({ orderBy: { createdAt: 'desc' } });
  rows.sort((a: any, b: any) => compareVersions(b.version, a.version));
  res.json({ releases: rows.map(serialize), maxMb: Math.round(MAX_APK_BYTES / (1024 * 1024)) });
});

// ---- resumable upload of the APK itself (same pieces-and-resume method as videos; see lib/uploads/staging.ts) ----
router.post('/uploads', requirePermission('app.create'), async (req: AuthedRequest, res: Response) => {
  const meta = createStage({ owner: owner(req), kind: 'apk', fileName: String(req.body?.fileName || ''), size: Number(req.body?.size), maxBytes: MAX_APK_BYTES, allowedExtensions: new Set(['.apk']) });
  res.status(201).json({ uploadId: meta.id, chunkSize: meta.chunkSize, totalChunks: meta.totalChunks });
});
router.get('/uploads/:id', requirePermission('app.create'), async (req: AuthedRequest, res: Response) => {
  const meta = loadStage(req.params.id, owner(req), 'apk');
  res.json({ uploadId: meta.id, size: meta.size, chunkSize: meta.chunkSize, totalChunks: meta.totalChunks, received: receivedChunks(meta) });
});
router.put('/uploads/:id/chunks/:index', requirePermission('app.create'), async (req: AuthedRequest, res: Response) => {
  const meta = loadStage(req.params.id, owner(req), 'apk');
  await writeChunk(meta, Number(req.params.index), req);
  res.json({ ok: true });
});
router.delete('/uploads/:id', requirePermission('app.create'), async (req: AuthedRequest, res: Response) => {
  discardStage(loadStage(req.params.id, owner(req), 'apk').id);
  res.status(204).end();
});

const VERSION_RE = /^\d+(\.\d+){1,3}$/;

/** An APK is a ZIP archive that contains AndroidManifest.xml; anything else is refused before it can be offered for download. */
function looksLikeApk(file: string): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    if (head.toString('binary') !== 'PK\x03\x04') return false;
    const tailLen = Math.min(size, 4 * 1024 * 1024);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    return tail.includes('AndroidManifest.xml');
  } finally {
    fs.closeSync(fd);
  }
}

function sha256Of(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

// POST /api/admin/app-releases { uploadId, version, notes?, mandatory?, publish?, makeLatest? }
router.post('/', requirePermission('app.create'), async (req: AuthedRequest, res: Response) => {
  const version = String(req.body?.version || '').trim();
  if (!VERSION_RE.test(version)) throw new HttpError(400, 'Version must look like 1.2.0');
  if (await prisma.appRelease.findUnique({ where: { platform_version: { platform: 'android', version } } })) {
    throw new HttpError(409, `Version ${version} already exists. Use a new version number.`);
  }
  const meta = loadStage(String(req.body?.uploadId || ''), owner(req), 'apk');
  fs.mkdirSync(APPS_DIR, { recursive: true });
  const storedName = `${uuid()}.apk`;
  const dest = path.join(APPS_DIR, storedName);
  await assemble(meta, dest);
  if (!looksLikeApk(dest)) {
    fs.rmSync(dest, { force: true });
    throw new HttpError(422, 'That file is not an Android app (APK). Check that you chose the built .apk file.', { code: 'NOT_AN_APK' });
  }
  const sha256 = await sha256Of(dest);
  const size = fs.statSync(dest).size;

  let stored = storedName;
  try {
    const up = await uploadToR2({ filePath: dest }, storedName, 'apps');
    if (up) {
      stored = up.url;
      fs.rmSync(dest, { force: true });
    }
  } catch (err) {
    console.warn('R2 upload of the APK failed, keeping the local copy:', err instanceof Error ? err.message : err);
  }

  const publish = req.body?.publish !== false;
  const hasLatest = (await prisma.appRelease.count({ where: { platform: 'android', isLatest: true, published: true } })) > 0;
  const makeLatest = publish && (req.body?.makeLatest === true || !hasLatest);
  const release = await prisma.$transaction(async (tx: any) => {
    if (makeLatest) await tx.appRelease.updateMany({ where: { platform: 'android', isLatest: true }, data: { isLatest: false } });
    return tx.appRelease.create({
      data: {
        platform: 'android',
        version,
        notes: String(req.body?.notes || '').slice(0, 1000),
        filename: stored,
        fileName: meta.fileName,
        size,
        sha256,
        published: publish,
        isLatest: makeLatest,
        mandatory: req.body?.mandatory === true,
        uploadedBy: req.admin!.email,
      },
    });
  });
  clearReleaseCache();
  audit(req, 'app_release.create', 'app_release', release.id, `${version}${makeLatest ? ' (latest)' : ''}`);
  res.status(201).json({ release: serialize(release) });
});

// PATCH /api/admin/app-releases/:id { notes?, mandatory?, published?, isLatest? }
router.patch('/:id', requirePermission('app.edit'), async (req: AuthedRequest, res: Response) => {
  const existing = await prisma.appRelease.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new HttpError(404, 'Release not found');
  const data: Record<string, unknown> = {};
  if (req.body.notes !== undefined) data.notes = String(req.body.notes).slice(0, 1000);
  if (req.body.mandatory !== undefined) data.mandatory = !!req.body.mandatory;
  let published = existing.published;
  if (req.body.published !== undefined) published = !!req.body.published;
  let isLatest = existing.isLatest;
  if (req.body.isLatest !== undefined) isLatest = !!req.body.isLatest;
  if (isLatest) published = true; // only a published release can be the one people are sent to
  if (!published) isLatest = false;
  data.published = published;
  data.isLatest = isLatest;
  const release = await prisma.$transaction(async (tx: any) => {
    if (isLatest) await tx.appRelease.updateMany({ where: { platform: existing.platform, isLatest: true, NOT: { id: existing.id } }, data: { isLatest: false } });
    return tx.appRelease.update({ where: { id: existing.id }, data });
  });
  clearReleaseCache();
  audit(req, 'app_release.update', 'app_release', release.id, `${release.version}: ${Object.keys(data).join(', ')}`);
  res.json({ release: serialize(release) });
});

router.delete('/:id', requirePermission('app.delete'), async (req: AuthedRequest, res: Response) => {
  const existing = await prisma.appRelease.findUnique({ where: { id: req.params.id } });
  if (!existing) throw new HttpError(404, 'Release not found');
  await prisma.appRelease.delete({ where: { id: existing.id } });
  if (/^https?:\/\//i.test(existing.filename)) await deleteFromR2ByUrl(existing.filename);
  else fs.rmSync(path.join(APPS_DIR, path.basename(existing.filename)), { force: true });
  // If the latest was removed, the newest remaining published release takes its place so the download link keeps working.
  if (existing.isLatest) {
    const rest = (await prisma.appRelease.findMany({ where: { platform: existing.platform, published: true } })).sort((a: any, b: any) => compareVersions(b.version, a.version));
    if (rest[0]) await prisma.appRelease.update({ where: { id: rest[0].id }, data: { isLatest: true } });
  }
  clearReleaseCache();
  audit(req, 'app_release.delete', 'app_release', existing.id, existing.version);
  res.status(204).end();
});

export default router;
