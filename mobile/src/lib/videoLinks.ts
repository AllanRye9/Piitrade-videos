import { mediaUrl } from '../config';
import type { Video } from '../types';

/** What a person receives when they share a video. Change this one function if shares should open a page on your site. */
export function videoShareUrl(video: Video): string {
  return mediaUrl(video.url) || video.url;
}

/** Product links come back from the server already tracked; only web addresses are ever opened. */
export function isWebUrl(url: unknown): url is string {
  return typeof url === 'string' && /^https?:\/\//i.test(url);
}
