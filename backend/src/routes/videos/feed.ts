import { Router, Request, Response } from 'express';
import { prisma } from '../../db';
import { HttpError } from '../../lib/core/httpError';
import { writeLimiter } from '../../middleware/rateLimit';
import { decodeCursor, encodeCursor, olderThan } from '../../lib/core/cursor';
import { attachProducts } from '../../lib/shops/videoProducts';
import { scoreVideo } from '../../lib/feed/feedRank';
import { rankForYou } from '../../lib/feed/personalization';
import type { Candidate } from '../../lib/feed/personalization';
import { dismissVideo, loadProfile, resetInterests } from '../../lib/feed/interests';
import { VideoRecord, getSessionId, serialize, fetchUploadersFor, fetchStatesFor } from './shared';

const router = Router();

// GET /api/videos?cursor=<videoId>&limit=20
//
// Cursor-paginated: without this, every feed load fetched the entire
// table (fine at dozens of videos, a real problem at thousands).
// Cursor is a video id rather than an offset, so results stay stable
// even as new videos are uploaded between page loads.
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

router.get('/', async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const cursor = decodeCursor(req.query.cursor);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(req.query.limit) || DEFAULT_PAGE_SIZE));

  // Hidden videos never appear. Admin-pinned videos are excluded from the cursor
  // walk and prepended (in pin order) to the first page only, so pagination stays valid.
  // The pinned list (first page only) does not depend on the page query, so both run at once.
  const [videos, pinned]: [VideoRecord[], VideoRecord[]] = await Promise.all([
    prisma.video.findMany({
      where: { hidden: false, pinRank: null, ...(cursor ? olderThan(cursor) : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1, // fetch one extra to know whether there's a next page
    }),
    cursor
      ? Promise.resolve([] as VideoRecord[])
      : prisma.video.findMany({ where: { hidden: false, pinRank: { not: null } }, orderBy: [{ pinRank: 'asc' }, { createdAt: 'desc' }], take: 20 }),
  ]);
  const hasMore = videos.length > limit;
  const regular = hasMore ? videos.slice(0, limit) : videos;
  const page = [...pinned, ...regular];

  const [stateMap, uploaderMap] = await Promise.all([fetchStatesFor(page.map((v) => v.id), sessionId), fetchUploadersFor(page, sessionId)]);
  res.json({
    videos: await attachProducts(page.map((v) => serialize(v, stateMap.get(v.id), v.uploaderSessionId ? uploaderMap.get(v.uploaderSessionId) : null)), sessionId),
    nextCursor: hasMore ? encodeCursor(regular[regular.length - 1].createdAt, regular[regular.length - 1].id) : null,
  });
});

// GET /api/videos/trending
//
// A safe ADDITION alongside the main feed rather than a replacement
// for it — the main feed's cursor pagination is proven and this
// deliberately doesn't touch it. Ranking is a classic "hot" score
// (engagement weighted, divided by a growing power of age in hours —
// the same shape Reddit/Hacker News use) computed in raw SQL, since
// Prisma's query builder has no way to ORDER BY a computed expression
// like this. No cursor: a capped top-50 list that's recomputed fresh
// on every load, not a feed you page through indefinitely.
// The ranking is a full-table scan, and every viewer opening the Trending tab ran
// it. The ordering barely changes in 30s, so share one result between requests
// (per-viewer state like "liked" is still fetched fresh below).
// What the ranking keeps per candidate, so Trending and For You share one scan of the table.
interface RankedCandidate extends Candidate {
  createdAt: Date;
}
let trendingCache: { at: number; items: RankedCandidate[] } | null = null;
const TRENDING_TTL_MS = 30_000;
const TRENDING_SIZE = 50;
/** Ranked candidates kept in the shared cache: more than Trending shows, so removing what a viewer saw still leaves a full list. */
const CANDIDATE_POOL = 200;

/** The globally ranked pool (best first), recomputed at most every 30 s and shared by every viewer. */
async function rankedCandidates(): Promise<RankedCandidate[]> {
  if (trendingCache && Date.now() - trendingCache.at < TRENDING_TTL_MS) return trendingCache.items;
  // Rank the newest 500 in JS so the score can include each video's click→sale record
  // (lib/feed/feedRank.ts). Older videos decay out of contention anyway.
  const candidates = await prisma.video.findMany({
    where: { hidden: false },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 500,
    select: { id: true, likes: true, comments: true, shares: true, views: true, createdAt: true, hashtags: true, uploaderSessionId: true },
  });
  const candidateIds = candidates.map((c: { id: string }) => c.id);
  const [clickRows, convRows] = candidateIds.length
    ? await Promise.all([
        prisma.click.groupBy({ by: ['videoId'], where: { videoId: { in: candidateIds } }, _count: { _all: true } }),
        prisma.conversion.findMany({ where: { click: { videoId: { in: candidateIds } } }, select: { click: { select: { videoId: true } } } }),
      ])
    : [[], []];
  const clicksBy = new Map<string, number>((clickRows as any[]).map((r) => [r.videoId as string, r._count._all as number]));
  const convsBy = new Map<string, number>();
  for (const r of convRows as any[]) {
    const vid = r.click?.videoId as string | undefined;
    if (vid) convsBy.set(vid, (convsBy.get(vid) || 0) + 1);
  }
  const now = Date.now();
  const items: RankedCandidate[] = candidates
    .map((c: any) => ({
      id: c.id as string,
      baseScore: scoreVideo({ ...c, clicks: clicksBy.get(c.id) || 0, conversions: convsBy.get(c.id) || 0 }, now),
      hashtags: (c.hashtags || []) as string[],
      uploaderSessionId: (c.uploaderSessionId ?? null) as string | null,
      createdAt: c.createdAt as Date,
    }))
    .sort((a: RankedCandidate, b: RankedCandidate) => b.baseScore - a.baseScore)
    .slice(0, CANDIDATE_POOL);
  trendingCache = { at: Date.now(), items };
  return items;
}

/** Loads, orders and serializes the videos for `ids` (in that order) exactly as every list endpoint returns them. */
async function respondWithVideos(res: Response, ids: string[], sessionId: string): Promise<void> {
  if (ids.length === 0) {
    res.json({ videos: [] });
    return;
  }
  const videos: VideoRecord[] = await prisma.video.findMany({ where: { id: { in: ids }, hidden: false } });
  const videoMap = new Map<string, VideoRecord>(videos.map((v) => [v.id, v]));
  // `IN (...)` doesn't preserve order — re-sort to match the ranking rather than whatever order Postgres returned.
  const ordered = ids.map((id: string) => videoMap.get(id)).filter((v: VideoRecord | undefined): v is VideoRecord => !!v);
  const [stateMap, uploaderMap] = await Promise.all([fetchStatesFor(ids, sessionId), fetchUploadersFor(ordered, sessionId)]);
  res.json({
    videos: await attachProducts(ordered.map((v: VideoRecord) => serialize(v, stateMap.get(v.id), v.uploaderSessionId ? uploaderMap.get(v.uploaderSessionId) : null)), sessionId),
  });
}

router.get('/trending', async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const pool = await rankedCandidates();
  // Videos this viewer already watched move to the end instead of vanishing, so the tab is never empty for a heavy viewer.
  const profile = await loadProfile(prisma, sessionId);
  const visible = pool.filter((c) => !profile.dismissed?.has(c.id));
  const unseen = visible.filter((c) => !profile.seen.has(c.id));
  const seen = visible.filter((c) => profile.seen.has(c.id));
  const ids = [...unseen, ...seen].slice(0, TRENDING_SIZE).map((c) => c.id);
  await respondWithVideos(res, ids, sessionId);
});

/** The newest videos of followed creators that did not make the shared pool (a creator's older uploads rarely rank in it). */
const FOLLOWED_EXTRA = 60;
async function withFollowedCreators(pool: RankedCandidate[], following: ReadonlySet<string>): Promise<RankedCandidate[]> {
  if (following.size === 0) return pool;
  try {
    const have = new Set(pool.map((c) => c.id));
    const rows = await prisma.video.findMany({
      where: { hidden: false, uploaderSessionId: { in: [...following].slice(0, 500) }, id: { notIn: [...have] } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: FOLLOWED_EXTRA,
      select: { id: true, likes: true, comments: true, shares: true, views: true, createdAt: true, hashtags: true, uploaderSessionId: true },
    });
    const now = Date.now();
    const extra: RankedCandidate[] = rows.map((c: any) => ({
      id: c.id as string,
      // No click/sale record for these (the pool's scan is where that is computed); the follow boost does the lifting.
      baseScore: scoreVideo({ ...c, clicks: 0, conversions: 0 }, now),
      hashtags: (c.hashtags || []) as string[],
      uploaderSessionId: (c.uploaderSessionId ?? null) as string | null,
      createdAt: c.createdAt as Date,
    }));
    return [...pool, ...extra];
  } catch {
    return pool; // an extra source failing must not take the feed down
  }
}

// GET /api/videos/for-you?limit=
//
// Trending, re-ranked for this viewer from what they like, save, follow and watch (lib/feed/personalization.ts).
// A viewer with no history gets plain Trending (minus videos they have already watched). No cursor: like Trending,
// a capped list recomputed on every load.
const FOR_YOU_DEFAULT = 30;
const FOR_YOU_MAX = 50;
router.get('/for-you', async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const raw = Number(req.query.limit);
  const limit = Number.isFinite(raw) && raw >= 1 ? Math.min(FOR_YOU_MAX, Math.floor(raw)) : FOR_YOU_DEFAULT;
  const [pool, profile] = await Promise.all([rankedCandidates(), loadProfile(prisma, sessionId)]);
  const candidates = await withFollowedCreators(pool, profile.following);
  await respondWithVideos(res, rankForYou(candidates, profile, limit), sessionId);
});

// POST /api/videos/:id/not-interested — "Not interested": never offered this video again in Trending or For You, and
// the feed shows less like it. Anonymous sessions have nothing to remember, so they get the same success answer.
router.post('/:id/not-interested', writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const video = await prisma.video.findUnique({ where: { id: req.params.id }, select: { id: true, hashtags: true, uploaderSessionId: true } });
  if (!video) throw new HttpError(404, 'Video not found');
  await dismissVideo(prisma, sessionId, video);
  res.json({ ok: true });
});

// DELETE /api/videos/for-you/interests — "Reset recommendations": forgets everything the feed learned about this session.
router.delete('/for-you/interests', writeLimiter, async (req: Request, res: Response) => {
  const cleared = await resetInterests(prisma, getSessionId(req));
  res.json({ cleared });
});

// GET /api/videos/search?q=
router.get('/search', async (req: Request, res: Response) => {
  const raw = String(req.query.q || '').trim().slice(0, 100);
  const q = raw.replace(/^#+/, '').trim(); // "#sneakers" and "sneakers" are the same search
  const sessionId = getSessionId(req);
  if (!q) {
    res.json({ videos: [] });
    return;
  }
  // Also match hashtags exactly and creators by handle/name (the old search only looked at title/description).
  const creators = await prisma.sessionProfile.findMany({
    where: { OR: [{ handle: { contains: q, mode: 'insensitive' } }, { displayName: { contains: q, mode: 'insensitive' } }], handle: { not: null } },
    select: { sessionId: true },
    take: 20,
  });
  const videos: VideoRecord[] = await prisma.video.findMany({
    where: {
      hidden: false,
      OR: [
        { title: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
        { hashtags: { has: q.toLowerCase() } },
        ...(creators.length ? [{ uploaderSessionId: { in: creators.map((c: { sessionId: string }) => c.sessionId) } }] : []),
      ],
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MAX_PAGE_SIZE, // safety cap — search has no pagination UI, just bounded results
  });
  const stateMap = await fetchStatesFor(videos.map((v) => v.id), sessionId);
  const uploaderMap = await fetchUploadersFor(videos, sessionId);
  res.json({ videos: await attachProducts(videos.map((v) => serialize(v, stateMap.get(v.id), v.uploaderSessionId ? uploaderMap.get(v.uploaderSessionId) : null)), sessionId) });
});

// GET /api/videos/hashtag/:tag?cursor=&limit=
//
// Two path segments, so this can't collide with GET /:id above despite
// both being registered as single-word-looking routes — Express only
// matches /:id against exactly one segment. Cursor-paginated the same
// way the main feed is (see GET / above).
router.get('/hashtag/:tag', async (req: Request, res: Response) => {
  const tag = req.params.tag.toLowerCase();
  const sessionId = getSessionId(req);
  const cursor = decodeCursor(req.query.cursor);
  const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, Number(req.query.limit) || DEFAULT_PAGE_SIZE));

  const videos: VideoRecord[] = await prisma.video.findMany({
    where: { hidden: false, hashtags: { has: tag }, ...(cursor ? olderThan(cursor) : {}) },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });
  const hasMore = videos.length > limit;
  const page = hasMore ? videos.slice(0, limit) : videos;

  const stateMap = await fetchStatesFor(page.map((v) => v.id), sessionId);
  const uploaderMap = await fetchUploadersFor(page, sessionId);
  res.json({
    tag,
    videos: await attachProducts(page.map((v) => serialize(v, stateMap.get(v.id), v.uploaderSessionId ? uploaderMap.get(v.uploaderSessionId) : null)), sessionId),
    nextCursor: hasMore ? encodeCursor(page[page.length - 1].createdAt, page[page.length - 1].id) : null,
  });
});

// GET /api/videos/hashtags/trending
//
// Postgres array columns don't have a Prisma query-builder way to
// "group by element", so this is the one place in the app using
// $queryRaw — a fixed, parameterless aggregate query with no user
// input in it, unnesting every video's hashtags array and counting
// occurrences. Capped to the 20 most-used tags.
router.get('/hashtags/trending', async (_req: Request, res: Response) => {
  const rows = await prisma.$queryRaw<{ tag: string; count: bigint }[]>`
    SELECT tag, count(*) as count
    FROM "Video", unnest(hashtags) AS tag
    GROUP BY tag
    ORDER BY count DESC, tag ASC
    LIMIT 20
  `;
  res.json({ hashtags: rows.map((r: { tag: string; count: bigint }) => ({ tag: r.tag, count: Number(r.count) })) });
});

export default router;
