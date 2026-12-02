import { ApiError } from '../../../lib/api';
import type { Video } from '../../../lib/types';

export const errMsg = (e: unknown, fallback: string): string => (e instanceof Error && e.message ? e.message : fallback);

export const isSignInRequired = (e: unknown): boolean => e instanceof ApiError && e.code === 'SIGN_IN_REQUIRED';

/** True while the person is typing, so keyboard shortcuts must not fire. */
export const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);

/** `base` followed by every video in `extra` that is not already in it (order kept). */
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
