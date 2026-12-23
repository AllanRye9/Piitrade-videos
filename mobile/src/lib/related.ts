import type { Video } from '../types';

export const MAX_SUGGESTIONS = 30;
const ENOUGH_BEFORE_TRENDING = 8;

interface Deps {
  getHashtagVideos: (tag: string) => Promise<{ videos: Video[] }>;
  getAccount: (handle: string) => Promise<{ videos: Video[] }>;
  getTrendingVideos: () => Promise<{ videos: Video[] }>;
}

/** The first copy of each video, in order. */
export function mergeVideos(...lists: Video[][]): Video[] {
  const seen = new Set<string>();
  const out: Video[] = [];
  for (const v of lists.flat()) {
    if (!seen.has(v.id)) { seen.add(v.id); out.push(v); }
  }
  return out;
}

/**
 * "You may like": videos that share a hashtag with `video`, then more from the same creator, topped up with what is
 * trending when that is not enough. Same rule as the web app's "You may like" tab. A failing source is skipped.
 */
export async function loadRelated(video: Video, api: Deps): Promise<Video[]> {
  const none: Video[] = [];
  const batches = await Promise.all([
    ...video.hashtags.slice(0, 2).map((tag) => api.getHashtagVideos(tag).then((r) => r.videos).catch(() => none)),
    video.uploader?.handle ? api.getAccount(video.uploader.handle).then((r) => r.videos).catch(() => none) : Promise.resolve(none),
  ]);
  let pool = mergeVideos(...batches).filter((v) => v.id !== video.id);
  if (pool.length < ENOUGH_BEFORE_TRENDING) {
    const trending = await api.getTrendingVideos().then((r) => r.videos).catch(() => none);
    pool = mergeVideos(pool, trending).filter((v) => v.id !== video.id);
  }
  return pool.slice(0, MAX_SUGGESTIONS);
}
