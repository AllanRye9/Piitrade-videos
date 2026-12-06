/** Public info about who uploaded a video — absent for videos with no
 *  (or no longer discoverable) uploader. See /u/:handle (AccountPage). */
export interface VideoUploader {
  handle: string;
  displayName: string | null;
  avatar: string | null;
  /** The signed-in viewer is this creator (hide Follow). */
  isOwn?: boolean;
  /** The viewer already follows this creator. */
  isFollowing?: boolean;
}

/** A shop product pinned to a video. Taps go through the attribution redirect, so no destination URL is exposed here. */
export interface VideoProduct {
  id: string;
  title: string;
  /** Shop name, e.g. "Piitrade". */
  site: string;
  /** Shop host, e.g. "piitrade.com". */
  host: string;
  startMs: number;
  /** null = until the video ends. */
  endMs: number | null;
  /** Hotspot as 0..1 fractions of the video frame; null = docked above the caption. */
  x: number | null;
  y: number | null;
  /** The viewer already saved this product. */
  saved?: boolean;
}

/** One entry in the viewer's Saved items list. */
export interface SavedItem {
  id: string;
  title: string;
  url: string;
  host: string;
  site: string;
  /** The video it was saved from (null if that video was deleted). */
  videoId: string | null;
  videoTitle: string | null;
  poster: string | null;
  createdAt: string;
}

/** What the creator edits when pinning a product (includes the destination link). */
export interface ProductPin {
  url: string;
  title: string;
  startMs: number;
  endMs: number | null;
  /** Hotspot (0..1 of the frame). Not editable in the app yet, but sent back unchanged so saving never erases one. */
  x?: number | null;
  y?: number | null;
}

export interface ProductSuggestion {
  title: string;
  url: string;
  image: string;
  price: string;
  startMs: number;
  endMs: number;
}

export interface SiteInfo {
  id: string;
  name: string;
  slug: string;
  baseUrl: string;
  country: string;
  currency: string;
}

/** One line of a creator's points history. */
export interface PointEntry {
  id: string;
  kind: 'earn' | 'spend' | 'refund' | 'reversal' | 'adjust';
  points: number;
  /** pending = on hold, available = usable, posted = a used/returned/adjusted line, void = cancelled before it became usable. */
  status: 'pending' | 'available' | 'posted' | 'void';
  availableAt: string | null;
  note: string;
  applicationId: string | null;
  createdAt: string;
}

export interface PointsSummary {
  enabled: boolean;
  balance: { available: number; pending: number; lifetimeEarned: number; lifetimeSpent: number };
  rules: { redeemThreshold: number; holdDays: number; minPointsPerSale: number; unitsPerPoint: number };
  canRedeem: boolean;
  entries: PointEntry[];
  nextCursor: string | null;
}

export interface Earnings {
  balances: Array<{ currency: string; pending: number; approved: number; paid: number }>;
  entries: Array<{
    id: string;
    amount: number;
    currency: string;
    status: 'pending' | 'approved' | 'paid' | 'reversed';
    createdAt: string;
    videoId: string | null;
    videoTitle: string | null;
  }>;
}

export type PromotionStatus = 'pending_review' | 'approved' | 'rejected' | 'active' | 'suspended' | 'completed' | 'cancelled' | 'lapsed';
export type PaymentStatus = 'initiated' | 'pending' | 'successful' | 'failed' | 'expired' | 'cancelled';
export type MomoNetwork = 'mtn' | 'airtel';

export interface PromotionPackage { id: string; name: string; description: string; durationDays: number; feeUgx: number; pointsCost: number }

export interface PromotionConfig {
  enabled: boolean;
  packages: PromotionPackage[];
  networks: { mtn: boolean; airtel: boolean };
  points: { enabled: boolean; redeemThreshold: number };
  payWindowHours: number;
}

export interface PromotionApplication {
  id: string;
  ref: string;
  status: PromotionStatus;
  title: string;
  description: string;
  productUrl: string;
  shop: { name: string; slug: string } | null;
  package: PromotionPackage | null;
  feeUgx: number;
  pointsCost: number;
  payBy: string | null;
  paidWith: 'momo' | 'points' | 'free' | 'manual' | null;
  paidAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  reviewNote: string;
  clicks: number;
  createdAt: string;
}

export interface PromotionPayment {
  id: string;
  ref: string;
  provider: string;
  /** Masked, e.g. "+256 7** *** 456". */
  phone: string;
  amountUgx: number;
  status: PaymentStatus;
  failureReason: string;
  expiresAt: string;
  createdAt: string;
}

export interface PromotionDetail {
  application: PromotionApplication;
  events: Array<{ id: string; type: string; label: string; actor: string; detail: string; createdAt: string }>;
  payments: PromotionPayment[];
  points: { available: number; redeemThreshold: number; canPay: boolean };
  payment?: PromotionPayment;
  unconfirmed?: boolean;
}

export interface Video {
  /** Products pinned to this video (empty/absent for older videos). */
  products?: VideoProduct[];
  id: string;
  title: string;
  description: string;
  url: string;
  poster: string | null;
  duration: number | null;
  /** Stored frame size in pixels; null for videos uploaded before the server recorded it. */
  width?: number | null;
  height?: number | null;
  likes: number;
  views: number;
  comments: number;
  shares: number;
  hashtags: string[];
  createdAt: string;
  liked: boolean;
  favorited: boolean;
  saved: boolean;
  uploader?: VideoUploader | null;
}

/** Summary shown on the discover list and at the top of a public
 *  /u/:handle profile page. */
export interface AccountSummary {
  handle: string;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
  videoCount: number;
  totalLikes: number;
  followersCount: number;
  /** Only present on the single-account page (GET /api/accounts/:handle) —
   *  omitted on the discover list, where it isn't worth a query per row. */
  followingCount?: number;
  isFollowing?: boolean;
}

export interface Comment {
  id: string;
  videoId: string;
  author: string;
  text: string;
  createdAt: string;
  likes: number;
  liked: boolean;
  /** Written by the signed-in viewer (can delete it). */
  mine?: boolean;
  /** Present on top-level comments (GET /:id/comments) — omitted on
   *  replies themselves, since a reply can't have its own replies
   *  (threading is flattened to one level — see the backend). */
  replyCount?: number;
}

/** One result card in the "Find on Piitrade" sheet — a classifieds
 *  listing from piitrade.com (or, for the local demo-catalog fallback,
 *  a stand-in that links to a piitrade.com search). There is nothing
 *  to add to a cart or check out: piitrade.com is a classifieds site,
 *  so the card just opens the listing there. */
export interface VisualSearchResult {
  id: string;
  name: string;
  /** Display price, e.g. "UGX 800,000". */
  price: string;
  /** Display original price when the seller has reduced it. */
  originalPrice?: string;
  category: string;
  image: string;
  description?: string;
  /** Opens this listing on piitrade.com. */
  listingUrl: string;
  location?: string;
  condition?: string;
  sellerName?: string;
  storeName?: string;
  verifiedSeller?: boolean;
  featured?: boolean;
  /** A paid promotion is live for this product (these are listed first). */
  promoted?: boolean;
  /** Which connected shop the listing is from (absent for the demo catalog). */
  shop?: { id: string; name: string };
  /** Only present for the local perceptual-hash fallback, where it's a real similarity score. */
  match?: number;
}

/** Response of both visual search and typed marketplace search. */
export interface MarketplaceSearchResponse {
  results: VisualSearchResult[];
  identification?: string;
  matchedQuery?: string | null;
  /** "See all results" on piitrade.com. */
  browseUrl?: string;
  /** Which connected shops were searched and which could not be reached this time. */
  shops?: { searched: Array<{ id: string; name: string; count: number }>; failed: Array<{ id: string; name: string }> };
}

/** Response of the screenshot search (POST /api/frame-search). */
export interface FrameSearchResponse extends MarketplaceSearchResponse {
  /** 'frame': found from the picture. 'title': the picture couldn't be interpreted (or what it shows isn't listed), so the video's title was searched. */
  source: 'frame' | 'title';
  note?: string;
  query?: string;
  /** Small JPEG data URL of the frame that was analysed. */
  frame?: string;
  atMs?: number;
  attempts: Array<{ atMs: number; identification: string | null; results: number; stopped?: string }>;
}

export interface AdminUser {
  id: string;
  email: string;
}

export interface AdminVideo {
  id: string;
  title: string;
  description: string;
  url: string;
  poster: string | null;
  likes: number;
  views: number;
  comments: number;
  createdAt: string;
}

export interface AdminProduct {
  id: string;
  name: string;
  price: string;
  category: string;
  image: string;
}

export interface AdminStats {
  videos: number;
  comments: number;
  products: number;
  totalViews: number;
  totalLikes: number;
}

export interface AppNotification {
  id: string;
  type: 'follow' | 'comment' | 'promotion' | 'points';
  read: boolean;
  createdAt: string;
  commentText: string | null;
  actor: { handle: string | null; displayName: string | null; avatar: string | null };
  video: { id: string; title: string; poster: string | null } | null;
}

export interface TrendingHashtag {
  tag: string;
  count: number;
}

/** GET /api/config — admin-managed settings (see backend/src/lib/core/settings.ts). */
export interface SiteConfig {
  guestPrompt: { enabled: boolean; firstAfterSeconds: number; baseGapSeconds: number; backoff: number; maxPerSession: number; autoHideSeconds: number };
  maintenance: { enabled: boolean; message: string };
  announcement: { enabled: boolean; text: string; link: string; level: 'info' | 'success' | 'warning'; version: string };
  features: { signups: boolean; uploads: boolean; comments: boolean; partnerApplications: boolean };
  app: { minVersion: string; latestVersion: string; updateUrl: string; updateMessage: string };
}
