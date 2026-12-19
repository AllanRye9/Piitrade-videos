import { Router } from 'express';
import feedRouter from './feed';
import detailRouter from './detail';
import uploadRouter from './upload';
import actionsRouter from './actions';
import commentsRouter from './comments';

/**
 * /api/videos, assembled from one file per concern. The order matters: the feed's fixed paths ('/trending', '/for-you',
 * '/search', ...) must be registered before the '/:id' routes that would otherwise swallow them.
 *
 *   shared.ts    types, getSessionId, resolveAssetUrl, serialize and the uploader/state lookups every part uses
 *   feed.ts      Latest, Trending, For You, search, hashtags, "Not interested", reset recommendations
 *   detail.ts    one video, and counting a view
 *   upload.ts    producing a video from an upload (transcode, edit, poster) and POST /
 *   actions.ts   like/favorite/save, share, products, delete, report
 *   comments.ts  comments, replies and comment likes
 *
 * Other routes import from here ('./videos'), so the public names are re-exported below.
 */
const router = Router();
router.use(feedRouter);
router.use(detailRouter);
router.use(uploadRouter);
router.use(actionsRouter);
router.use(commentsRouter);

export { getSessionId, resolveAssetUrl, serialize } from './shared';
export { produceVideo, videoAlreadyUploaded } from './upload';
export type { ProduceHooks } from './upload';
export default router;
