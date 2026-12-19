/**
 * "For You" ranking. Pure functions: no database, no clock (the caller passes `now`), no randomness, so the same input
 * always gives the same order and every rule is covered by tests.
 *
 *   score = baseScore × interestMultiplier × followBoost × seenPenalty
 *
 *  - baseScore          the same trending score everyone gets (engagement, freshness, conversion nudge).
 *  - interestMultiplier 0.3×–3×, from how much the viewer's learned tag and creator weights favour the video.
 *  - followBoost        1.5× for creators the viewer follows.
 *  - seenPenalty        0.05× for videos the viewer already watched, so they sink without the list ever running dry.
 *
 * Two rules keep the feed from narrowing: no more than MAX_PER_CREATOR videos from one creator while others are
 * available, and every EXPLORE_EVERY-th slot goes to the best-ranked unseen video regardless of taste.
 * A viewer with no history gets exactly the trending order (minus what they have seen).
 */

export const HALF_LIFE_DAYS = 30;
export const WEIGHT_MIN = -5;
export const WEIGHT_MAX = 20;
export const INTEREST_SLOPE = 0.15;
export const MULTIPLIER_MIN = 0.3;
export const MULTIPLIER_MAX = 3;
export const FOLLOW_BOOST = 1.5;
export const SEEN_PENALTY = 0.05;
export const MAX_TAGS_SCORED = 5;
export const MAX_PER_CREATOR = 3;
export const EXPLORE_EVERY = 5;

/** What each kind of action teaches. Positive = more like this, negative = less. */
export const SIGNAL_DELTA = {
  like: 3,
  unlike: -3,
  save: 3,
  unsave: -3,
  completed: 2,
  halfWatched: 1,
  skipped: -1,
  /** An explicit "not interested" is the clearest negative there is, so it outweighs a like. */
  notInterested: -5,
} as const;
export type Signal = keyof typeof SIGNAL_DELTA;

/** A watch under this long, of a video that is longer, counts as a skip. */
export const SKIP_MS = 2000;
export const HALF_WATCH_RATIO = 0.5;
export const COMPLETE_RATIO = 0.9;

export interface Candidate {
  id: string;
  /** The ranking everybody shares (higher is better). */
  baseScore: number;
  hashtags: readonly string[];
  uploaderSessionId: string | null;
  createdAt: Date | string | number;
}

export interface Profile {
  /** Hashtag → current (already faded) weight. */
  tags: ReadonlyMap<string, number>;
  /** Uploader session id → current weight. */
  creators: ReadonlyMap<string, number>;
  /** Uploader session ids the viewer follows. */
  following: ReadonlySet<string>;
  /** Video ids the viewer has already watched. */
  seen: ReadonlySet<string>;
  /** Video ids the viewer marked "Not interested": never shown again. */
  dismissed?: ReadonlySet<string>;
}

export const EMPTY_PROFILE: Profile = { tags: new Map(), creators: new Map(), following: new Set(), seen: new Set() };

const finite = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** `weight` as it is `now`, after fading since `updatedAt`. */
export function decayedWeight(weight: number, updatedAt: Date | string | number, now: Date): number {
  const then = new Date(updatedAt).getTime();
  const days = Number.isFinite(then) ? Math.max(0, (now.getTime() - then) / 86_400_000) : 0;
  return finite(weight) * Math.pow(0.5, days / HALF_LIFE_DAYS);
}

/** The new stored weight after one signal, kept inside WEIGHT_MIN..WEIGHT_MAX. */
export function applySignal(current: number, signal: Signal): number {
  return clamp(finite(current) + SIGNAL_DELTA[signal], WEIGHT_MIN, WEIGHT_MAX);
}

/** What a watch report teaches, or null when it teaches nothing (too little to judge). */
export function watchSignal(watchMs: number, durationSec: number | null | undefined, previousWatchMs: number, wasCompleted: boolean): Signal | null {
  if (typeof watchMs !== 'number' || !Number.isFinite(watchMs)) return null; // an unreadable report teaches nothing
  const ms = Math.max(0, watchMs);
  const durationMs = finite(durationSec) * 1000;
  if (durationMs > 0 && ms >= durationMs * COMPLETE_RATIO) return wasCompleted ? null : 'completed';
  if (durationMs > 0 && ms >= durationMs * HALF_WATCH_RATIO) return previousWatchMs >= durationMs * HALF_WATCH_RATIO ? null : 'halfWatched';
  // A quick swipe-away from a video that is clearly longer; only the first report counts.
  if (ms < SKIP_MS && durationMs > SKIP_MS * 2 && previousWatchMs <= 0) return 'skipped';
  return null;
}

/** How much the viewer's learned taste favours this video, as a multiplier. 1 with no taste data. */
export function interestMultiplier(candidate: Pick<Candidate, 'hashtags' | 'uploaderSessionId'>, profile: Profile): number {
  const tags = [...new Set(candidate.hashtags)].slice(0, MAX_TAGS_SCORED);
  let tagSum = 0;
  for (const tag of tags) tagSum += finite(profile.tags.get(tag));
  // Square root so a video with many tags is not favoured just for having many.
  const tagPart = tags.length ? tagSum / Math.sqrt(tags.length) : 0;
  const creatorPart = candidate.uploaderSessionId ? finite(profile.creators.get(candidate.uploaderSessionId)) : 0;
  return clamp(1 + INTEREST_SLOPE * (tagPart + creatorPart), MULTIPLIER_MIN, MULTIPLIER_MAX);
}

export function forYouScore(candidate: Candidate, profile: Profile): number {
  const followed = candidate.uploaderSessionId && profile.following.has(candidate.uploaderSessionId) ? FOLLOW_BOOST : 1;
  const seen = profile.seen.has(candidate.id) ? SEEN_PENALTY : 1;
  const score = Math.max(0, finite(candidate.baseScore)) * interestMultiplier(candidate, profile) * followed * seen;
  return Number.isFinite(score) ? score : 0;
}

const timeOf = (c: Candidate): number => {
  const t = new Date(c.createdAt).getTime();
  return Number.isFinite(t) ? t : 0;
};

/** Higher score first; ties go to the newer video, then the higher id, so the order never changes between requests. */
function byScore(score: (c: Candidate) => number) {
  return (a: Candidate, b: Candidate) => score(b) - score(a) || timeOf(b) - timeOf(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

/**
 * Up to `limit` candidate ids, best first, with the variety rules applied.
 * The input is not modified, and each id appears at most once.
 */
export function rankForYou(candidates: readonly Candidate[], profile: Profile, limit: number): string[] {
  const count = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  if (count === 0 || candidates.length === 0) return [];

  const unique = [...new Map(candidates.map((c) => [c.id, c])).values()].filter((c) => !profile.dismissed?.has(c.id));
  const byTaste = [...unique].sort(byScore((c) => forYouScore(c, profile)));
  // Exploration ignores taste (and anything already seen): the best of what everyone else is watching.
  const explore = unique.filter((c) => !profile.seen.has(c.id)).sort(byScore((c) => finite(c.baseScore)));

  const picked: string[] = [];
  const chosen = new Set<string>();
  const perCreator = new Map<string, number>();
  const room = (c: Candidate): boolean => !c.uploaderSessionId || (perCreator.get(c.uploaderSessionId) ?? 0) < MAX_PER_CREATOR;
  const take = (c: Candidate): void => {
    picked.push(c.id);
    chosen.add(c.id);
    if (c.uploaderSessionId) perCreator.set(c.uploaderSessionId, (perCreator.get(c.uploaderSessionId) ?? 0) + 1);
  };
  const next = (list: readonly Candidate[], cursor: { i: number }, respectCap: boolean): Candidate | null => {
    for (; cursor.i < list.length; cursor.i++) {
      const c = list[cursor.i];
      if (!chosen.has(c.id) && (!respectCap || room(c))) return c;
    }
    return null;
  };

  const tasteAt = { i: 0 };
  const exploreAt = { i: 0 };
  while (picked.length < count && picked.length < unique.length) {
    const exploreSlot = (picked.length + 1) % EXPLORE_EVERY === 0;
    // Each source is tried with the per-creator cap first; the cap is only dropped once nothing else is left to show.
    const pick =
      (exploreSlot ? next(explore, exploreAt, true) : null) ??
      next(byTaste, tasteAt, true) ??
      next(explore, exploreAt, true) ??
      next(byTaste, { i: 0 }, false);
    if (!pick) break;
    take(pick);
  }
  return picked;
}
