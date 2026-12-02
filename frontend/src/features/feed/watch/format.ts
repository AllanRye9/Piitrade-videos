import { mediaUrl } from '../../../lib/config';
import type { Video } from '../../../lib/types';

export const UNTITLED = 'Untitled video';

export function compact(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.round(n));
}

/** "9-13" for this year, "2025-9-13" for an older one. Empty for an unreadable date. */
export function shortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const md = `${d.getMonth() + 1}-${d.getDate()}`;
  return d.getFullYear() === new Date().getFullYear() ? md : `${d.getFullYear()}-${md}`;
}

export function ago(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d`;
  return shortDate(iso);
}

/** Absolute URL for an uploaded file; never throws. */
export function media(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return mediaUrl(url);
  } catch {
    return url;
  }
}

export const creatorName = (v: Video): string => (v.uploader ? v.uploader.displayName || `@${v.uploader.handle}` : 'Piitrade');
export const videoTitle = (v: Video): string => v.title.trim() || v.description.trim() || UNTITLED;
export const shareUrl = (v: Video): string => `${window.location.origin}/v/${encodeURIComponent(v.id)}`;
