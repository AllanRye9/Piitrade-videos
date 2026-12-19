import { Router, Request, Response } from 'express';
import { prisma } from '../../db';
import { HttpError } from '../../lib/core/httpError';
import { viewLimiter } from '../../middleware/rateLimit';
import { attachProducts } from '../../lib/shops/videoProducts';
import { VideoRecord, getSessionId, serialize, fetchUploadersFor, fetchStatesFor } from './shared';

const router = Router();

/**
 * Counts one view per session per video. Returns true only the first time this
 * session watches this video. Atomic: the flip is a conditional UPDATE, and the
 * first-ever row is a CREATE that a concurrent request can't also win (unique
 * (sessionId, videoId)), so two simultaneous calls never double-count.
 */
async function recordView(sessionId: string, videoId: string): Promise<boolean> {
  if (sessionId === 'anonymous') return false; // no identity → can't de-duplicate, so don't count
  let first = false;
  const flipped = await prisma.userVideoState.updateMany({ where: { sessionId, videoId, viewedAt: null }, data: { viewedAt: new Date() } });
  if (flipped.count > 0) {
    first = true;
  } else {
    try {
      await prisma.userVideoState.create({ data: { sessionId, videoId, viewedAt: new Date() } });
      first = true;
    } catch (err: any) {
      if (err?.code === 'P2002') return false; // row exists and was already counted
      if (err?.code === 'P2003') throw new HttpError(404, 'Video not found'); // video doesn't exist
      throw err;
    }
  }
  if (first) await prisma.video.update({ where: { id: videoId }, data: { views: { increment: 1 } } });
  return first;
}

// POST /api/videos/:id/view — called by the app once a video has actually been
// watched for a moment. (Previously only GET /:id counted views, which the feed
// never calls, so feed views were never recorded.)
router.post('/:id/view', viewLimiter, async (req: Request, res: Response) => {
  const counted = await recordView(getSessionId(req), req.params.id);
  res.json({ counted });
});

// GET /api/videos/:id
router.get('/:id', async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const video: VideoRecord | null = await prisma.video.findUnique({ where: { id: req.params.id } });
  if (!video || (video as any).hidden) throw new HttpError(404, 'Video not found');

  await recordView(sessionId, video.id); // once per session, not once per refresh/crawler hit
  const fresh: VideoRecord = (await prisma.video.findUnique({ where: { id: video.id } })) ?? video;
  const stateMap = await fetchStatesFor([video.id], sessionId);
  const uploaderMap = await fetchUploadersFor([fresh], sessionId);
  res.json({ video: (await attachProducts([serialize(fresh, stateMap.get(video.id), fresh.uploaderSessionId ? uploaderMap.get(fresh.uploaderSessionId) : null)], sessionId))[0] });
});

export default router;
