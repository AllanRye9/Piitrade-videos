/**
 * Response normalisers: the one place server data is cleaned before screens see it.
 *
 *   video.ts     videos, hashtags
 *   search.ts    marketplace and frame search
 *   social.ts    notifications, comments, accounts
 *   products.ts  sites, product pins, suggestions, saved items
 *   rewards.ts   points and promotions
 *
 * `shape()` builds a response normaliser from per-field ones; `collect()` is the shared list loop.
 */
export { normalizeCursor, pluck, shape } from './primitives';
export { normalizeHashtags, normalizeVideo, normalizeVideos } from './video';
export { normalizeFrameResponse, normalizeMarketplaceResponse } from './search';
export { normalizeAccounts, normalizeComments, normalizeNotifications } from './social';
export { normalizePins, normalizeSavedItems, normalizeSites, normalizeSuggestions } from './products';
export {
  normalizePointEntries,
  normalizeCheckIn,
  normalizePointsSummary,
  normalizePromotionApplication,
  normalizePromotionApplications,
  normalizePromotionConfig,
  normalizePromotionDetail,
} from './rewards';
