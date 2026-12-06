/**
 * Trending ranking. Pure functions: no database, no clock (the caller passes `now`), no randomness, so the same
 * input always gives the same order and every rule below is covered by tests.
 *
 *   score = engagement × freshness × conversionFactor × locationBoost
 *
 *  - engagement      likes, comments, shares and views, weighted (a comment says more than a view).
 *  - freshness       halves every FRESHNESS_HALF_LIFE_HOURS, so yesterday's hit beats last month's.
 *  - conversionFactor 0.8×–1.5× from the smoothed click→sale rate (docs/ATTRIBUTION.md, "Ranking"). A video with no
 *                    data is exactly neutral (1×) and a single lucky sale moves it only a little.
 *  - locationBoost   videos tagged with the viewer's own location rank a little higher.
 *
 * Nothing here can throw or return NaN: counts that are missing, negative or not finite count as zero, and a date
 * that cannot be read counts as very old.
 */

export const WEIGHTS = { like: 3, comment: 5, share: 4, view: 0.25 } as const;

export const FRESHNESS_HALF_LIFE_HOURS = 48;
/** Even a very old video keeps a sliver of its score, so an empty feed never ranks everything at zero. */
export const FRESHNESS_FLOOR = 0.02;

export const CONVERSION_MIN = 0.8;
export const CONVERSION_MAX = 1.5;
/** Click→sale rate assumed for a video with no data. */
export const CONVERSION_PRIOR_RATE = 0.02;
/** How many clicks' worth of evidence the prior is worth: bigger = a few sales move the factor less. */
export const CONVERSION_PRIOR_CLICKS = 200;

export const LOCATION_BOOST = 1.25;

/** What the ranking needs to know about one video. */
export interface RankableVideo {
  id: string;
  createdAt: Date | string | number;
  likes: number;
  comments: number;
  shares: number;
  views: number;
  locationId?: string | null;
}

export interface ConversionStats {
  clicks: number;
  conversions: number;
}

export interface RankOptions {
  now: Date;
  /** The viewer's location, if they have one. */
  viewerLocationId?: string | null;
  /** Click and sale counts by video id (a video with no entry has no data). */
  stats?: ReadonlyMap<string, ConversionStats>;
}

/** A count: finite and not negative, otherwise 0. */
export function safeCount(n: unknown): number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}

/** Hours since `createdAt`; never negative, and very large when the date cannot be read. */
export function ageHours(createdAt: Date | string | number, now: Date): number {
  const created = new Date(createdAt).getTime();
  const current = now.getTime();
  if (!Number.isFinite(created) || !Number.isFinite(current)) return Number.POSITIVE_INFINITY;
  return Math.max(0, (current - created) / 3_600_000);
}

export function engagement(v: Pick<RankableVideo, 'likes' | 'comments' | 'shares' | 'views'>): number {
  return safeCount(v.likes) * WEIGHTS.like + safeCount(v.comments) * WEIGHTS.comment + safeCount(v.shares) * WEIGHTS.share + safeCount(v.views) * WEIGHTS.view;
}

/** 1 for a brand-new video, 0.5 after one half-life, never below FRESHNESS_FLOOR. */
export function freshness(hours: number): number {
  if (!Number.isFinite(hours)) return FRESHNESS_FLOOR;
  return Math.max(FRESHNESS_FLOOR, Math.pow(0.5, Math.max(0, hours) / FRESHNESS_HALF_LIFE_HOURS));
}

/**
 * 0.8×–1.5× from the smoothed click→sale rate. The rate is pulled toward CONVERSION_PRIOR_RATE by
 * CONVERSION_PRIOR_CLICKS pseudo-clicks, so no data gives exactly 1× and one early sale barely registers.
 */
export function conversionFactor(stats: ConversionStats | undefined): number {
  const clicks = safeCount(stats?.clicks);
  // A sale needs a click, so sales can never outnumber clicks.
  const conversions = Math.min(safeCount(stats?.conversions), clicks);
  const rate = (conversions + CONVERSION_PRIOR_RATE * CONVERSION_PRIOR_CLICKS) / (clicks + CONVERSION_PRIOR_CLICKS);
  const factor = Math.sqrt(rate / CONVERSION_PRIOR_RATE);
  return Math.min(CONVERSION_MAX, Math.max(CONVERSION_MIN, factor));
}

export function locationBoost(videoLocationId: string | null | undefined, viewerLocationId: string | null | undefined): number {
  return videoLocationId && viewerLocationId && videoLocationId === viewerLocationId ? LOCATION_BOOST : 1;
}

export function trendingScore(video: RankableVideo, options: RankOptions): number {
  const score =
    engagement(video) *
    freshness(ageHours(video.createdAt, options.now)) *
    conversionFactor(options.stats?.get(video.id)) *
    locationBoost(video.locationId, options.viewerLocationId);
  return Number.isFinite(score) ? score : 0;
}

/**
 * The `limit` highest-scoring videos, best first. Ties go to the newer video, then to the higher id, so the order is
 * the same on every request. The input is not modified.
 */
export function rankTrending<T extends RankableVideo>(videos: readonly T[], limit: number, options: RankOptions): T[] {
  const count = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const scored = videos.map((video) => ({
    video,
    score: trendingScore(video, options),
    time: Number.isFinite(new Date(video.createdAt).getTime()) ? new Date(video.createdAt).getTime() : 0,
  }));
  scored.sort((a, b) => b.score - a.score || b.time - a.time || (a.video.id < b.video.id ? 1 : a.video.id > b.video.id ? -1 : 0));
  return scored.slice(0, count).map((s) => s.video);
}
