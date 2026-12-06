import { ApiError } from '../../../lib/api';
import { mediaUrl } from '../../../lib/config';
import type { Video } from '../../../lib/types';

export const isSignInRequired = (e: unknown): boolean => e instanceof ApiError && e.code === 'SIGN_IN_REQUIRED';

/** True while the person is typing in a field (keyboard shortcuts must not fire then). */
export const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

/** The playable/viewable address for a stored media path (`undefined` when there is none). */
export function media(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return mediaUrl(url);
  } catch {
    return url;
  }
}

export const creatorName = (v: Video): string => (v.uploader ? v.uploader.displayName || `@${v.uploader.handle}` : 'Piitrade');
export const videoTitle = (v: Video): string => v.title.trim() || v.description.trim() || 'Untitled video';
export const shareUrl = (v: Video): string => `${window.location.origin}/v/${encodeURIComponent(v.id)}`;

/** `base` followed by the videos in `extra` it does not already contain. */
export function mergeVideos(base: Video[], extra: Video[]): Video[] {
  const seen = new Set(base.map((v) => v.id));
  const out = base.slice();
  for (const v of extra) {
    if (!seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  }
  return out;
}

export async function copyLink(url: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}
