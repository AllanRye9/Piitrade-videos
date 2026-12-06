import { rankTrending } from './feedRanking';
import type { ConversionStats } from './feedRanking';
import type { FeedCursor, FeedStore, FeedVideoRow, TrendingTag } from './feedStore';
import { TtlCache } from './ttlCache';

/** The caller asked for something that cannot be answered (a garbled cursor, an empty hashtag). Maps to HTTP 400. */
export class FeedInputError extends Error {}

export const LIMITS = {
  latest: { default: 10, max: 30 },
  hashtag: { default: 12, max: 30 },
  trending: { default: 30, max: 50 },
  search: { default: 30, max: 50 },
  hashtags: { default: 15, max: 30 },
} as const;

export const MAX_PINNED = 10;
export const MAX_QUERY_LENGTH = 80;
export const MAX_TAG_LENGTH = 50;

/** How far back "trending" looks, and how many candidates it ranks. */
export const TRENDING_WINDOW_DAYS = 14;
export const TRENDING_CANDIDATES = 300;
/** Below this many recent videos, older ones fill the list so a young app never shows an empty Trending tab. */
export const TRENDING_MIN_RECENT = 20;
export const TRENDING_TTL_MS = 30_000;
export const HASHTAGS_TTL_MS = 60_000;

const DAY_MS = 86_400_000;

export interface FeedPage {
  rows: FeedVideoRow[];
  /** Pass back to get the next page; null when this was the last. */
  nextCursor: string | null;
}

export interface FeedService {
  latest(input: { limit?: unknown; cursor?: unknown }): Promise<FeedPage>;
  trending(input: { limit?: unknown; sessionId?: string | null }): Promise<FeedVideoRow[]>;
  search(input: { query?: unknown; limit?: unknown }): Promise<FeedVideoRow[]>;
  hashtag(input: { tag: unknown; limit?: unknown; cursor?: unknown }): Promise<FeedPage & { tag: string }>;
  trendingHashtags(input: { limit?: unknown }): Promise<TrendingTag[]>;
}

// ---------------------------------------------------------------- input handling
/** A whole number between 1 and `max`; anything unreadable gives `fallback`. */
export function clampLimit(value: unknown, fallback: number, max: number): number {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(n)));
}

export function encodeCursor(cursor: FeedCursor): string {
  return Buffer.from(JSON.stringify({ t: cursor.createdAt.toISOString(), i: cursor.id })).toString('base64url');
}

/** `null` when there is no cursor (the first page); throws FeedInputError for one that is not ours. */
export function decodeCursor(raw: unknown): FeedCursor | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || raw.length > 300) throw new FeedInputError('Invalid cursor');
  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed === 'object' && parsed !== null) {
      const { t, i } = parsed as { t?: unknown; i?: unknown };
      const createdAt = typeof t === 'string' ? new Date(t) : null;
      if (createdAt && !Number.isNaN(createdAt.getTime()) && typeof i === 'string' && i.length > 0 && i.length <= 100) return { createdAt, id: i };
    }
  } catch {
    /* falls through to the error below */
  }
  throw new FeedInputError('Invalid cursor');
}

/** Search text: trimmed, single-spaced, and short enough to be a search. Empty when there is nothing to look for. */
export function normalizeQuery(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_LENGTH) : '';
}

/** "#Land" → "land": the form hashtags are stored in. */
export function normalizeTag(raw: unknown): string {
  const tag = typeof raw === 'string' ? raw.trim().replace(/^#+/, '').trim().toLowerCase().slice(0, MAX_TAG_LENGTH) : '';
  if (!tag) throw new FeedInputError('A hashtag is required');
  return tag;
}

/** How well a video matches a search: 0 title, 1 hashtag, 2 description only. */
function matchTier(row: FeedVideoRow, query: string): number {
  const q = query.toLowerCase();
  if (row.title.toLowerCase().includes(q)) return 0;
  if (row.hashtags.includes(q.replace(/^#+/, ''))) return 1;
  return 2;
}

// ---------------------------------------------------------------- the service
export interface FeedServiceOptions {
  /** The clock; tests pass a fixed one. */
  now?: () => Date;
}

export function createFeedService(store: FeedStore, options: FeedServiceOptions = {}): FeedService {
  const now = options.now ?? (() => new Date());
  const trendingCache = new TtlCache<{ rows: FeedVideoRow[]; stats: ReadonlyMap<string, ConversionStats> }>(() => now().getTime());
  const hashtagCache = new TtlCache<TrendingTag[]>(() => now().getTime());

  /** One page of a newest-first list: asks for one extra row to know whether there is a next page. */
  function toPage(rows: FeedVideoRow[], limit: number): FeedPage {
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return { rows: page, nextCursor: rows.length > limit && last ? encodeCursor({ createdAt: last.createdAt, id: last.id }) : null };
  }

  return {
    async latest(input) {
      const limit = clampLimit(input.limit, LIMITS.latest.default, LIMITS.latest.max);
      const after = decodeCursor(input.cursor);
      // Pinned videos sit on top of the first page only; later pages carry on from where the newest-first list stopped.
      const [pinned, rows] = await Promise.all([after ? Promise.resolve([]) : store.pinned(MAX_PINNED), store.latest({ limit: limit + 1, after })]);
      const page = toPage(rows, limit);
      return { rows: [...pinned, ...page.rows], nextCursor: page.nextCursor };
    },

    async trending(input) {
      const limit = clampLimit(input.limit, LIMITS.trending.default, LIMITS.trending.max);
      const pool = await trendingCache.get('candidates', TRENDING_TTL_MS, async () => {
        const since = new Date(now().getTime() - TRENDING_WINDOW_DAYS * DAY_MS);
        let rows = await store.trendingCandidates({ since, limit: TRENDING_CANDIDATES });
        if (rows.length < TRENDING_MIN_RECENT) {
          const seen = new Set(rows.map((r) => r.id));
          const older = await store.trendingCandidates({ since: null, limit: TRENDING_CANDIDATES });
          rows = [...rows, ...older.filter((r) => !seen.has(r.id))];
        }
        // The conversion factor is a nudge: if its numbers cannot be read, trending still works without it.
        const stats = await store.conversionStats(rows.map((r) => r.id)).catch(() => new Map<string, ConversionStats>());
        return { rows, stats };
      });
      const viewerLocationId = input.sessionId ? await store.viewerLocation(input.sessionId).catch(() => null) : null;
      return rankTrending(pool.rows, limit, { now: now(), viewerLocationId, stats: pool.stats });
    },

    async search(input) {
      const query = normalizeQuery(input.query);
      if (!query) return [];
      const limit = clampLimit(input.limit, LIMITS.search.default, LIMITS.search.max);
      const rows = await store.search({ query, limit });
      // Newest first within each kind of match: a title match beats a mention in the description.
      return rows
        .map((row, order) => ({ row, order, tier: matchTier(row, query) }))
        .sort((a, b) => a.tier - b.tier || a.order - b.order)
        .map((x) => x.row);
    },

    async hashtag(input) {
      const tag = normalizeTag(input.tag);
      const limit = clampLimit(input.limit, LIMITS.hashtag.default, LIMITS.hashtag.max);
      const rows = await store.byHashtag({ tag, limit: limit + 1, after: decodeCursor(input.cursor) });
      return { tag, ...toPage(rows, limit) };
    },

    async trendingHashtags(input) {
      const limit = clampLimit(input.limit, LIMITS.hashtags.default, LIMITS.hashtags.max);
      return hashtagCache.get(`hashtags:${limit}`, HASHTAGS_TTL_MS, async () => {
        const since = new Date(now().getTime() - TRENDING_WINDOW_DAYS * DAY_MS);
        const recent = await store.trendingHashtags({ since, limit });
        return recent.length > 0 ? recent : store.trendingHashtags({ since: null, limit });
      });
    },
  };
}
