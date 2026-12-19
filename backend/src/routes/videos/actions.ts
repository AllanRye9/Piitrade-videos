import { Router, Request, Response } from 'express';
import path from 'path';
import { prisma } from '../../db';
import { VIDEOS_DIR, POSTERS_DIR } from '../../paths';
import { HttpError } from '../../lib/core/httpError';
import { uploadLimiter, writeLimiter } from '../../middleware/rateLimit';
import { requireAccount } from '../../middleware/requireAccount';
import { removeStoredFile } from '../admin/helpers';
import { attachProducts, loadActiveSites, replaceVideoProducts } from '../../lib/shops/videoProducts';
import { validateProducts } from '../../lib/shops/shoppable';
import { extractKeyframes } from '../../lib/video/keyframes';
import { identifyImage } from '../../lib/search/aiSearch';
import { searchSites, searchConfigured } from '../../lib/search/searchSites';
import { learn } from '../../lib/feed/interests';
import { VideoRecord, getSessionId } from './shared';

const router = Router();

/**
 * Flips one boolean flag on the (session, video) state row and reports whether
 * it actually changed. Conditional UPDATE / unique CREATE, so concurrent or
 * repeated taps can't both "win" — the earlier read-then-write version let a
 * double-tap increment `likes` twice for a single like.
 */
async function setFlag(sessionId: string, videoId: string, field: 'liked' | 'favorited' | 'saved', want: boolean): Promise<boolean> {
  const flipped = await prisma.userVideoState.updateMany({ where: { sessionId, videoId, [field]: !want }, data: { [field]: want } });
  if (flipped.count > 0) return true;
  if (!want) return false; // already false (or no row yet)
  try {
    await prisma.userVideoState.create({ data: { sessionId, videoId, [field]: true } });
    return true;
  } catch (err: any) {
    if (err?.code === 'P2002') return false; // someone else just set it
    throw err;
  }
}

function makeToggleHandler(field: 'liked' | 'favorited' | 'saved') {
  return async (req: Request, res: Response) => {
    const sessionId = getSessionId(req);
    const videoId = req.params.id;
    const video = await prisma.video.findUnique({ where: { id: videoId } });
    if (!video) throw new HttpError(404, 'Video not found');

    const existing = await prisma.userVideoState.findUnique({ where: { sessionId_videoId: { sessionId, videoId } } });
    const newValue = !(existing?.[field] ?? false);
    const changed = await setFlag(sessionId, videoId, field, newValue);

    let likes = video.likes;
    if (field === 'liked') {
      // Atomic increment in the database — never `video.likes + 1` from a stale read.
      const updated = changed
        ? await prisma.video.update({ where: { id: videoId }, data: { likes: { increment: newValue ? 1 : -1 } } })
        : await prisma.video.findUnique({ where: { id: videoId } });
      likes = Math.max(0, updated?.likes ?? video.likes);
    }

    // Teach the For You feed. Only when the flag really flipped, so a repeated request cannot stack up weight.
    if (changed && (field === 'liked' || field === 'saved')) {
      void learn(prisma, sessionId, video, field === 'liked' ? (newValue ? 'like' : 'unlike') : newValue ? 'save' : 'unsave');
    }

    // Report the state as stored, which is what the app reconciles to.
    const stored = await prisma.userVideoState.findUnique({ where: { sessionId_videoId: { sessionId, videoId } } });
    res.json({ [field]: stored?.[field] ?? newValue, likes });
  };
}

async function loadOwnedVideo(req: Request): Promise<VideoRecord> {
  const sessionId = getSessionId(req);
  const video: VideoRecord | null = await prisma.video.findUnique({ where: { id: req.params.id } });
  if (!video) throw new HttpError(404, 'Video not found');
  if (!video.uploaderSessionId || video.uploaderSessionId !== sessionId) throw new HttpError(403, 'You can only edit your own videos');
  return video;
}

// GET /api/videos/:id/products — the creator's own pins including destination links (public payloads omit them).
router.get('/:id/products', requireAccount, async (req: Request, res: Response) => {
  const video = await loadOwnedVideo(req);
  const rows = await prisma.videoProduct.findMany({ where: { videoId: video.id }, orderBy: [{ position: 'asc' }, { startMs: 'asc' }] });
  res.json({ products: rows.map((p: any) => ({ id: p.id, url: p.url, title: p.title, startMs: p.startMs, endMs: p.endMs ?? null, x: p.x ?? null, y: p.y ?? null })) });
});

// PUT /api/videos/:id/products  { products: [{ url, title?, startMs?, endMs?, x?, y? }] } — creator replaces the pinned products.
router.put('/:id/products', requireAccount, writeLimiter, async (req: Request, res: Response) => {
  const video = await loadOwnedVideo(req);
  const checked = validateProducts(req.body?.products ?? [], await loadActiveSites(), video.duration ?? null);
  if ('error' in checked) throw new HttpError(400, checked.error, { code: 'INVALID_PRODUCTS' });
  await replaceVideoProducts(video.id, checked.products);
  const [withProducts] = await attachProducts([{ id: video.id }]);
  res.json({ products: withProducts.products });
});

// POST /api/videos/:id/suggest-products — AI-assisted tagging. Samples at most 3 keyframes from the
// stored video, identifies what's in each and searches the marketplace. The creator confirms or edits.
// Cost is bounded: ≤3 AI calls per request, and the heavy-upload rate limit applies.
router.post('/:id/suggest-products', requireAccount, uploadLimiter, async (req: Request, res: Response) => {
  const video = await loadOwnedVideo(req);
  if (!process.env.AI_SEARCH || !(await searchConfigured())) {
    throw new HttpError(503, 'Product suggestions are not configured on this server', { code: 'SUGGESTIONS_UNAVAILABLE' });
  }
  const input = /^https?:\/\//i.test(video.filename) ? video.filename : path.join(VIDEOS_DIR, path.basename(video.filename));
  const durationSec = video.duration ?? 10;
  const frames = await extractKeyframes(input, durationSec);

  const seen = new Set<string>();
  const suggestions: Array<{ shop?: string; title: string; url: string; image: string; price: string; startMs: number; endMs: number }> = [];
  for (const f of frames) {
    try {
      const ident = await identifyImage(f.jpeg, 'image/jpeg');
      const outcome = await searchSites(ident.text);
      for (const p of outcome.results.slice(0, 3)) {
        if (seen.has(p.listingUrl)) continue;
        seen.add(p.listingUrl);
        suggestions.push({
          shop: p.shop?.name,
          title: p.name,
          url: p.listingUrl,
          image: p.image,
          price: p.price,
          startMs: Math.max(0, f.atMs - 1500),
          endMs: Math.min(Math.ceil(durationSec * 1000), f.atMs + 3500),
        });
      }
    } catch (err) {
      console.warn(`[suggest-products] frame at ${f.atMs}ms failed`, err);
    }
  }
  res.json({ suggestions });
});

// DELETE /api/videos/:id — a creator removes their own video (and its stored files).
// Only the uploader's session may do this; everyone else gets 403 (admins use /api/admin/videos).
router.delete('/:id', requireAccount, writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const video = await prisma.video.findUnique({ where: { id: req.params.id } });
  if (!video) throw new HttpError(404, 'Video not found');
  if (!video.uploaderSessionId || video.uploaderSessionId !== sessionId) {
    throw new HttpError(403, 'You can only delete your own videos');
  }
  await prisma.video.delete({ where: { id: video.id } }); // comments/likes/reports cascade
  await removeStoredFile(video.filename, VIDEOS_DIR).catch((err: unknown) => console.warn('video file cleanup failed', err));
  if (video.posterFilename) await removeStoredFile(video.posterFilename, POSTERS_DIR).catch((err: unknown) => console.warn('poster cleanup failed', err));
  res.status(204).send();
});

router.post('/:id/like', requireAccount, makeToggleHandler('liked'));
router.post('/:id/favorite', requireAccount, makeToggleHandler('favorited'));
router.post('/:id/save', requireAccount, makeToggleHandler('saved'));

// POST /api/videos/:id/share
//
// Called when the viewer actually uses the share sheet or copies the
// link (see VideoCard.tsx) — a raw activity counter, not a per-session
// toggle like like/save above: sharing the same video twice is normal,
// so there's no state to read back, just an increment. This is what
// makes "how often is this shared" visible at all — nothing tracked
// it before, because nothing in the app could be shared before (no
// per-video permalink existed until this feature added one — see
// AccountPage-style single-video route at /v/:id).
router.post('/:id/share', writeLimiter, async (req: Request, res: Response) => {
  const video = await prisma.video.update({
    where: { id: req.params.id },
    data: { shares: { increment: 1 } },
  }).catch(() => null);
  if (!video) throw new HttpError(404, 'Video not found');
  res.json({ shares: video.shares });
});

const REPORT_REASONS = new Set(['spam', 'inappropriate', 'copyright', 'other']);

// POST /api/videos/:id/report  { reason }
//
// No moderation UI existed anywhere before this — bad content only
// came down if an admin happened to see it. One report per (video,
// session) — see the Report model's unique constraint — so this can't
// be scripted into a fake-report pile-on by one anonymous session.
router.post('/:id/report', requireAccount, writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const videoId = req.params.id;
  const reason = String(req.body?.reason || '').trim().toLowerCase();
  if (!REPORT_REASONS.has(reason)) {
    throw new HttpError(400, `reason must be one of: ${[...REPORT_REASONS].join(', ')}`);
  }

  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video) throw new HttpError(404, 'Video not found');

  await prisma.report.upsert({
    where: { videoId_sessionId: { videoId, sessionId } },
    update: { reason },
    create: { videoId, sessionId, reason },
  });

  res.status(201).json({ reported: true });
});

export default router;
