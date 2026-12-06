import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import type { ConversionStats } from './feedRanking';

/**
 * Everything the public video lists read from the database, behind one small interface so the logic on top of it
 * (paging, ranking, caching) can be tested without a database.
 *
 * Every query below keeps `hidden: false`: a video an admin hid never appears on any public list.
 */

const videoInclude = Prisma.validator<Prisma.VideoInclude>()({
  products: { orderBy: [{ position: 'asc' }, { startMs: 'asc' }], include: { site: true } },
});

/** A full video row with its pinned products (and their shops), exactly what a video serializer needs. */
export type FeedVideoRow = Prisma.VideoGetPayload<{ include: typeof videoInclude }>;

/** A position in the newest-first list: the last video of the previous page. */
export interface FeedCursor {
  createdAt: Date;
  id: string;
}

export interface TrendingTag {
  tag: string;
  count: number;
}

export interface FeedStore {
  /** Videos an admin pinned to the top of the Latest feed, best pin first. */
  pinned(limit: number): Promise<FeedVideoRow[]>;
  /** Newest-first videos that are not pinned, starting after `after`. */
  latest(opts: { limit: number; after: FeedCursor | null }): Promise<FeedVideoRow[]>;
  /** The most engaging videos since `since` (or of all time when null): the pool the trending ranking picks from. */
  trendingCandidates(opts: { since: Date | null; limit: number }): Promise<FeedVideoRow[]>;
  /** Clicks and sales per video, for the ranking's conversion factor. Videos without any are simply absent. */
  conversionStats(videoIds: readonly string[]): Promise<Map<string, ConversionStats>>;
  /** Newest-first videos whose title, description or hashtags match `query`. */
  search(opts: { query: string; limit: number }): Promise<FeedVideoRow[]>;
  /** Newest-first videos carrying `tag` (already lower-cased, without the #), starting after `after`. */
  byHashtag(opts: { tag: string; limit: number; after: FeedCursor | null }): Promise<FeedVideoRow[]>;
  trendingHashtags(opts: { since: Date | null; limit: number }): Promise<TrendingTag[]>;
  /** The location a viewer chose for their profile, if any. */
  viewerLocation(sessionId: string): Promise<string | null>;
}

type Db = Pick<PrismaClient, 'video' | 'click' | 'conversion' | 'sessionProfile' | '$queryRaw'>;

/** Newest first; the id breaks ties so two videos created in the same millisecond never swap places between pages. */
const NEWEST_FIRST = [{ createdAt: 'desc' }, { id: 'desc' }] as Prisma.VideoOrderByWithRelationInput[];

/** Rows strictly after the cursor in newest-first order. */
function afterCursor(after: FeedCursor | null): Prisma.VideoWhereInput {
  if (!after) return {};
  return { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] };
}

export function createPrismaFeedStore(db: Db): FeedStore {
  return {
    pinned: (limit) =>
      db.video.findMany({
        where: { hidden: false, pinRank: { not: null } },
        orderBy: [{ pinRank: 'asc' }, { createdAt: 'desc' }],
        take: limit,
        include: videoInclude,
      }),

    latest: ({ limit, after }) =>
      db.video.findMany({
        where: { hidden: false, pinRank: null, ...afterCursor(after) },
        orderBy: NEWEST_FIRST,
        take: limit,
        include: videoInclude,
      }),

    trendingCandidates: ({ since, limit }) =>
      db.video.findMany({
        where: { hidden: false, ...(since ? { createdAt: { gte: since } } : {}) },
        orderBy: [{ likes: 'desc' }, { comments: 'desc' }, { views: 'desc' }, { id: 'desc' }],
        take: limit,
        include: videoInclude,
      }),

    async conversionStats(videoIds) {
      const stats = new Map<string, ConversionStats>();
      if (videoIds.length === 0) return stats;
      const ids = [...videoIds];
      const [clicks, conversions] = await Promise.all([
        db.click.groupBy({ by: ['videoId'], where: { videoId: { in: ids } }, _count: { _all: true } }),
        db.conversion.findMany({ where: { reversedAt: null, click: { videoId: { in: ids } } }, select: { click: { select: { videoId: true } } }, take: 10_000 }),
      ]);
      for (const row of clicks) {
        if (row.videoId) stats.set(row.videoId, { clicks: row._count._all, conversions: 0 });
      }
      for (const row of conversions) {
        const entry = row.click.videoId ? stats.get(row.click.videoId) : undefined;
        if (entry) entry.conversions += 1;
      }
      return stats;
    },

    search: ({ query, limit }) =>
      db.video.findMany({
        where: {
          hidden: false,
          OR: [
            { title: { contains: query, mode: 'insensitive' } },
            { description: { contains: query, mode: 'insensitive' } },
            { hashtags: { has: query.replace(/^#+/, '').toLowerCase() } },
          ],
        },
        orderBy: NEWEST_FIRST,
        take: limit,
        include: videoInclude,
      }),

    byHashtag: ({ tag, limit, after }) =>
      db.video.findMany({
        where: { hidden: false, hashtags: { has: tag }, ...afterCursor(after) },
        orderBy: NEWEST_FIRST,
        take: limit,
        include: videoInclude,
      }),

    async trendingHashtags({ since, limit }) {
      const rows = since
        ? await db.$queryRaw<{ tag: string; count: number }[]>`
            SELECT t.tag AS tag, COUNT(DISTINCT v."id")::int AS count
            FROM "Video" v, unnest(v."hashtags") AS t(tag)
            WHERE v."hidden" = false AND v."createdAt" >= ${since} AND t.tag <> ''
            GROUP BY t.tag ORDER BY count DESC, t.tag ASC LIMIT ${limit}`
        : await db.$queryRaw<{ tag: string; count: number }[]>`
            SELECT t.tag AS tag, COUNT(DISTINCT v."id")::int AS count
            FROM "Video" v, unnest(v."hashtags") AS t(tag)
            WHERE v."hidden" = false AND t.tag <> ''
            GROUP BY t.tag ORDER BY count DESC, t.tag ASC LIMIT ${limit}`;
      return rows.map((r) => ({ tag: String(r.tag), count: Number(r.count) }));
    },

    async viewerLocation(sessionId) {
      const profile = await db.sessionProfile.findUnique({ where: { sessionId }, select: { locationId: true } });
      return profile?.locationId ?? null;
    },
  };
}
