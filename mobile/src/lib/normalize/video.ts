import type { TrendingHashtag, Video, VideoProduct, VideoUploader } from '../../types';
import { bool, collect, isObj, num, numOrNull, positiveOrNull, str, strOrNull, timestamp } from './primitives';

function normalizeProduct(raw: unknown): VideoProduct | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return {
    ...(raw as object),
    id,
    title: str(raw.title),
    site: str(raw.site),
    host: str(raw.host),
    startMs: num(raw.startMs),
    endMs: numOrNull(raw.endMs),
    x: numOrNull(raw.x),
    y: numOrNull(raw.y),
    saved: bool(raw.saved),
  } as VideoProduct;
}

/** A video with every field present; `null` when it has no id or nothing to play. */
export function normalizeVideo(raw: unknown): Video | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  const url = str(raw.url).trim();
  if (!id || !url) return null;
  const up = raw.uploader;
  const uploader =
    isObj(up) && str(up.handle).trim()
      ? ({ ...(up as object), handle: str(up.handle), displayName: strOrNull(up.displayName), avatar: strOrNull(up.avatar) } as VideoUploader)
      : null;
  return {
    ...(raw as object),
    id,
    title: str(raw.title),
    description: str(raw.description),
    url,
    poster: strOrNull(raw.poster),
    duration: numOrNull(raw.duration),
    width: positiveOrNull(raw.width),
    height: positiveOrNull(raw.height),
    likes: num(raw.likes),
    views: num(raw.views),
    comments: num(raw.comments),
    shares: num(raw.shares),
    hashtags: Array.isArray(raw.hashtags) ? raw.hashtags.filter((h): h is string => typeof h === 'string') : [],
    createdAt: timestamp(raw.createdAt),
    liked: bool(raw.liked),
    favorited: bool(raw.favorited),
    saved: bool(raw.saved),
    uploader,
    products: collect(raw.products, normalizeProduct),
  } as Video;
}

/** Always an array: anything that is not a list is an empty list; unusable and duplicate rows are dropped. */
export const normalizeVideos = (raw: unknown): Video[] => collect(raw, normalizeVideo, (v) => v.id);

function normalizeHashtag(item: unknown): TrendingHashtag | null {
  const tag = typeof item === 'string' ? item.trim() : isObj(item) ? str(item.tag).trim() : '';
  return tag ? { tag, count: isObj(item) ? num(item.count) : 0 } : null;
}

export const normalizeHashtags = (raw: unknown): TrendingHashtag[] => collect(raw, normalizeHashtag, (h) => h.tag);
