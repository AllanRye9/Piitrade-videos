import { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { HttpError } from '../lib/core/httpError';
import { FeedInputError } from '../lib/feed/feedService';
import type { FeedService } from '../lib/feed/feedService';
import type { FeedVideoRow } from '../lib/feed/feedStore';

/**
 * The public video lists: Latest, Trending, Search, a hashtag's videos and the trending hashtags.
 *
 * Mount it BEFORE the existing videos router on the same path; it answers only these five GET routes and passes every
 * other request (uploads, likes, comments, one video, …) on untouched:
 *
 *   app.use('/api/videos', createVideoFeedRouter({ service, serialize, getSessionId, searchLimiter }), videosRouter);
 *
 * See docs/FEED.md for the wiring and for what `serialize` must do.
 */

/**
 * Turns video rows into the JSON the apps receive (media URLs, uploader, products, and what the viewer has liked or
 * saved). It must return one entry per row, in the same order. Pass the same function the existing videos routes use.
 * `viewerSessionId` is '' for a caller with no session. The rows are shared between requests: do not modify them.
 */
export type SerializeVideos = (rows: FeedVideoRow[], viewerSessionId: string) => Promise<unknown[]>;

export interface VideoFeedDeps {
  service: FeedService;
  serialize: SerializeVideos;
  /** The existing helper that reads the X-Session-Id header. */
  getSessionId: (req: Request) => string;
  /** Rate limit for the search route (the existing `searchLimiter`). */
  searchLimiter?: RequestHandler;
}

const passThrough: RequestHandler = (_req, _res, next) => next();

export function createVideoFeedRouter(deps: VideoFeedDeps): Router {
  const { service, serialize } = deps;
  const router = Router();

  /** The viewer's session, or '' when there is none: these lists are public, so a missing session is not an error. */
  const sessionOf = (req: Request): string => {
    try {
      return deps.getSessionId(req) || '';
    } catch {
      return '';
    }
  };

  const render = async (rows: FeedVideoRow[], req: Request): Promise<unknown[]> => {
    const videos = await serialize(rows, sessionOf(req));
    if (!Array.isArray(videos)) throw new Error('serialize must return an array');
    return videos;
  };

  /** Runs a handler; a bad request from the caller becomes a 400, anything else goes to the normal error handler. */
  const handle =
    (fn: (req: Request, res: Response) => Promise<void>): RequestHandler =>
    async (req, res, next) => {
      try {
        await fn(req, res);
      } catch (error) {
        next(error instanceof FeedInputError ? new HttpError(400, error.message) : error);
      }
    };

  // GET /api/videos?cursor=&limit= — newest first, admin-pinned videos on top of the first page.
  router.get(
    '/',
    handle(async (req, res) => {
      const page = await service.latest({ limit: req.query.limit, cursor: req.query.cursor });
      res.json({ videos: await render(page.rows, req), nextCursor: page.nextCursor });
    })
  );

  // GET /api/videos/trending
  router.get(
    '/trending',
    handle(async (req, res) => {
      const rows = await service.trending({ limit: req.query.limit, sessionId: sessionOf(req) || null });
      res.json({ videos: await render(rows, req) });
    })
  );

  // GET /api/videos/search?q= — no text means no results (not an error), so a half-typed box never fails.
  router.get(
    '/search',
    deps.searchLimiter ?? passThrough,
    handle(async (req, res) => {
      const rows = await service.search({ query: req.query.q, limit: req.query.limit });
      res.json({ videos: await render(rows, req) });
    })
  );

  // GET /api/videos/hashtags/trending — declared before /hashtag/:tag and the existing /:id so neither can swallow it.
  router.get(
    '/hashtags/trending',
    handle(async (req, res) => {
      res.json({ hashtags: await service.trendingHashtags({ limit: req.query.limit }) });
    })
  );

  // GET /api/videos/hashtag/:tag?cursor=&limit=
  router.get(
    '/hashtag/:tag',
    handle(async (req, res) => {
      const page = await service.hashtag({ tag: req.params.tag, limit: req.query.limit, cursor: req.query.cursor });
      res.json({ tag: page.tag, videos: await render(page.rows, req), nextCursor: page.nextCursor });
    })
  );

  return router;
}
