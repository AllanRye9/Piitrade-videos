/**
 * Where the API lives.
 *
 * - On the live site (videos.piitrade.com) it is always https://videos.piitrade.com, whatever was baked in at build
 *   time, so a stale VITE_API_BASE_URL in the hosting settings can't point the site at a dead backend.
 * - Everywhere else (the Android app, previews, local builds) it is VITE_API_BASE_URL, the backend's full
 *   origin with no trailing slash. The Android app runs from https://localhost and must set it.
 * - When the frontend and backend share an origin (Docker Compose with nginx proxying /api and /uploads)
 *   it stays empty and every request is a plain relative path.
 *
 * Every API call and every video/poster/product-image URL resolves against it.
 */
import { resolveApiBase } from './apiBase';

export { PRODUCTION_API_BASE } from './apiBase';
export const API_BASE = resolveApiBase(import.meta.env.VITE_API_BASE_URL, typeof location === 'undefined' ? undefined : location.hostname);

/** Resolves a backend-relative path (e.g. `/uploads/videos/x.mp4`) against API_BASE. */
export function mediaUrl(path: string | null | undefined): string | undefined {
  if (!path) return undefined;
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path}`;
}

/**
 * The public piitrade.com classifieds marketplace this app is the
 * video companion of. Piitrade Videos never sells anything itself —
 * every "buy", "contact the seller", "sell" or "safety" path leads to
 * a page on this site. Override with VITE_PIITRADE_SITE_URL (no
 * trailing slash) for staging.
 */
export function resolvePiitradeSiteUrl(configured?: string): string {
  const siteUrl = configured?.trim().replace(/\/+$/, '') || 'https://piitrade.com';
  return new URL(siteUrl).hostname.toLowerCase() === 'videos.piitrade.com' ? 'https://piitrade.com' : siteUrl;
}

export const PIITRADE_SITE_URL = resolvePiitradeSiteUrl(import.meta.env.VITE_PIITRADE_SITE_URL);

/**
 * Where "Browse listings" and "Sell something" land on piitrade.com. Kept in one place so every menu, sidebar and
 * dialog agrees. If the marketplace's routes differ, override per environment with VITE_PIITRADE_BROWSE_PATH /
 * VITE_PIITRADE_SELL_PATH instead of editing components.
 */
export const PIITRADE_PATHS = {
  browse: (import.meta.env.VITE_PIITRADE_BROWSE_PATH as string | undefined) || '/listings',
  sell: (import.meta.env.VITE_PIITRADE_SELL_PATH as string | undefined) || '/listings/create',
  safety: '/safety',
} as const;

/** A page on piitrade.com, tagged so the marketplace can attribute the visit to the videos app. */
export function piitradeUrl(path: string): string {
  const url = new URL(`${PIITRADE_SITE_URL}${path.startsWith('/') ? '' : '/'}${path}`);
  url.searchParams.set('utm_source', 'piitrade_videos');
  url.searchParams.set('utm_medium', 'video');
  return url.toString();
}

/** The longest video that can be published, in seconds — keep in sync with MAX_VIDEO_SECONDS in backend/src/lib/video/videoLimits.ts. */
export const MAX_VIDEO_SECONDS = 60;

/** Largest file the server accepts. Keep in sync with MAX_VIDEO_UPLOAD_BYTES in backend/src/middleware/upload.ts. */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
