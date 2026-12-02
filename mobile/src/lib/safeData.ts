import type {
  AppNotification,
  Comment,
  AccountSummary,
  FrameSearchResponse,
  MarketplaceSearchResponse,
  PointEntry,
  PointsSummary,
  ProductPin,
  ProductSuggestion,
  PromotionApplication,
  PromotionConfig,
  PromotionDetail,
  PromotionPackage,
  PromotionPayment,
  SavedItem,
  SiteInfo,
  TrendingHashtag,
  Video,
  VideoProduct,
  VideoUploader,
  VisualSearchResult,
} from '../types';

/**
 * Server responses are normalised here, once, at the API boundary, so every screen can rely on the shapes in
 * types.ts. A trending/new/search row that is missing a field (`hashtags`, `liked`, `products`…), has a number
 * as a string (raw SQL counts), or is `null` would otherwise crash whichever screen maps over it. Rows that
 * cannot be shown at all (no id or no playable url) are dropped instead of crashing the list.
 */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : v === null || v === undefined ? fallback : String(v));
const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};
const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = num(v, Number.NaN);
  return Number.isFinite(n) ? n : null;
};
const bool = (v: unknown): boolean => v === true || v === 'true' || v === 1;

function normalizeProduct(raw: Record<string, unknown>): VideoProduct | null {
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
  const products = Array.isArray(raw.products)
    ? raw.products.filter(isObj).map(normalizeProduct).filter((p): p is VideoProduct => p !== null)
    : [];
  const hashtags = Array.isArray(raw.hashtags) ? raw.hashtags.filter((h): h is string => typeof h === 'string') : [];
  return {
    ...(raw as object),
    id,
    title: str(raw.title),
    description: str(raw.description),
    url,
    poster: strOrNull(raw.poster),
    duration: numOrNull(raw.duration),
    likes: num(raw.likes),
    views: num(raw.views),
    comments: num(raw.comments),
    shares: num(raw.shares),
    hashtags,
    createdAt: str(raw.createdAt, new Date(0).toISOString()),
    liked: bool(raw.liked),
    favorited: bool(raw.favorited),
    saved: bool(raw.saved),
    uploader,
    products,
  } as Video;
}

/** Always an array: anything that is not a list is an empty list; unusable and duplicate rows are dropped. */
export function normalizeVideos(raw: unknown): Video[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Video[] = [];
  for (const item of raw) {
    const v = normalizeVideo(item);
    if (v && !seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  }
  return out;
}

export const normalizeCursor = (raw: unknown): string | null => strOrNull(raw);

export function normalizeHashtags(raw: unknown): TrendingHashtag[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: TrendingHashtag[] = [];
  for (const item of raw) {
    const tag = typeof item === 'string' ? item.trim() : isObj(item) ? str(item.tag).trim() : '';
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push({ tag, count: isObj(item) ? num(item.count) : 0 });
  }
  return out;
}

function normalizeResult(raw: unknown): VisualSearchResult | null {
  if (!isObj(raw)) return null;
  const listingUrl = str(raw.listingUrl).trim();
  if (!listingUrl) return null;
  const shopRaw = raw.shop;
  const shop = isObj(shopRaw) && str(shopRaw.id).trim() ? { id: str(shopRaw.id), name: str(shopRaw.name) || str(shopRaw.id) } : undefined;
  return {
    ...(raw as object),
    id: str(raw.id).trim() || listingUrl,
    name: str(raw.name, 'Listing'),
    price: str(raw.price),
    category: str(raw.category),
    image: str(raw.image),
    listingUrl,
    promoted: bool(raw.promoted),
    shop,
  } as VisualSearchResult;
}

function normalizeShops(raw: unknown): MarketplaceSearchResponse['shops'] {
  if (!isObj(raw)) return undefined;
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isObj) : []);
  return {
    searched: rows(raw.searched).map((s) => ({ id: str(s.id), name: str(s.name) || str(s.id), count: num(s.count) })),
    failed: rows(raw.failed).map((s) => ({ id: str(s.id), name: str(s.name) || str(s.id) })),
  };
}

export function normalizeMarketplaceResponse(raw: unknown): MarketplaceSearchResponse {
  const r = isObj(raw) ? raw : {};
  const seen = new Set<string>();
  const results: VisualSearchResult[] = [];
  for (const item of Array.isArray(r.results) ? r.results : []) {
    const v = normalizeResult(item);
    if (v && !seen.has(v.id)) {
      seen.add(v.id);
      results.push(v);
    }
  }
  const out: MarketplaceSearchResponse = { results };
  if (typeof r.identification === 'string') out.identification = r.identification;
  if (r.matchedQuery !== undefined) out.matchedQuery = strOrNull(r.matchedQuery);
  if (typeof r.browseUrl === 'string' && r.browseUrl) out.browseUrl = r.browseUrl;
  const shops = normalizeShops(r.shops);
  if (shops) out.shops = shops;
  return out;
}

export function normalizeFrameResponse(raw: unknown): FrameSearchResponse {
  const r = isObj(raw) ? raw : {};
  const out: FrameSearchResponse = {
    ...normalizeMarketplaceResponse(raw),
    source: r.source === 'frame' ? 'frame' : 'title',
    attempts: (Array.isArray(r.attempts) ? r.attempts.filter(isObj) : []).map((a) => ({
      atMs: num(a.atMs),
      identification: strOrNull(a.identification),
      results: num(a.results),
      ...(typeof a.stopped === 'string' ? { stopped: a.stopped } : {}),
    })),
  };
  if (typeof r.note === 'string') out.note = r.note;
  if (typeof r.query === 'string') out.query = r.query;
  if (typeof r.frame === 'string' && r.frame) out.frame = r.frame;
  if (r.atMs !== undefined && r.atMs !== null) out.atMs = num(r.atMs);
  return out;
}

// ------------------------------------------------------------------ notifications
const NOTIFICATION_TYPES = ['follow', 'comment', 'promotion', 'points'] as const;

/** `actor` is always an object (system messages from Piitrade have no person), unknown types are dropped. */
export function normalizeNotifications(raw: unknown): { notifications: AppNotification[]; nextCursor: string | null; unreadCount: number } {
  const r = isObj(raw) ? raw : {};
  const seen = new Set<string>();
  const notifications: AppNotification[] = [];
  for (const item of Array.isArray(r.notifications) ? r.notifications : []) {
    if (!isObj(item)) continue;
    const id = str(item.id).trim();
    const type = NOTIFICATION_TYPES.find((t) => t === item.type);
    if (!id || !type || seen.has(id)) continue;
    seen.add(id);
    const actor = isObj(item.actor) ? item.actor : {};
    const video = isObj(item.video) && str(item.video.id).trim() ? item.video : null;
    notifications.push({
      id,
      type,
      read: bool(item.read),
      createdAt: str(item.createdAt, new Date(0).toISOString()),
      commentText: strOrNull(item.commentText),
      actor: { handle: strOrNull(actor.handle), displayName: strOrNull(actor.displayName), avatar: strOrNull(actor.avatar) },
      video: video ? { id: str(video.id), title: str(video.title), poster: strOrNull(video.poster) } : null,
    });
  }
  return { notifications, nextCursor: normalizeCursor(r.nextCursor), unreadCount: Math.max(0, Math.round(num(r.unreadCount))) };
}

// ------------------------------------------------------------------ points
const POINT_KINDS = ['earn', 'spend', 'refund', 'reversal', 'adjust'] as const;
const POINT_STATUSES = ['pending', 'available', 'posted', 'void'] as const;

export function normalizePointEntries(raw: unknown): PointEntry[] {
  const seen = new Set<string>();
  const out: PointEntry[] = [];
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!isObj(e)) continue;
    const id = str(e.id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      kind: POINT_KINDS.find((k) => k === e.kind) ?? 'adjust',
      points: num(e.points),
      status: POINT_STATUSES.find((k) => k === e.status) ?? 'posted',
      availableAt: strOrNull(e.availableAt),
      note: str(e.note),
      applicationId: strOrNull(e.applicationId),
      createdAt: str(e.createdAt, new Date(0).toISOString()),
    });
  }
  return out;
}

/** Throws nothing: a missing balance/rules block becomes zeros so the Points sheet always renders. */
export function normalizePointsSummary(raw: unknown): PointsSummary {
  const r = isObj(raw) ? raw : {};
  const b = isObj(r.balance) ? r.balance : {};
  const rules = isObj(r.rules) ? r.rules : {};
  return {
    enabled: r.enabled === undefined ? true : bool(r.enabled),
    balance: { available: num(b.available), pending: num(b.pending), lifetimeEarned: num(b.lifetimeEarned), lifetimeSpent: num(b.lifetimeSpent) },
    rules: { redeemThreshold: num(rules.redeemThreshold), holdDays: num(rules.holdDays), minPointsPerSale: num(rules.minPointsPerSale), unitsPerPoint: num(rules.unitsPerPoint, 1) },
    canRedeem: bool(r.canRedeem),
    entries: normalizePointEntries(r.entries),
    nextCursor: normalizeCursor(r.nextCursor),
  };
}

// ------------------------------------------------------------------ promotions
const PROMOTION_STATUSES = ['pending_review', 'approved', 'rejected', 'active', 'suspended', 'completed', 'cancelled', 'lapsed'] as const;
const PAYMENT_STATUSES = ['initiated', 'pending', 'successful', 'failed', 'expired', 'cancelled'] as const;

function normalizePackage(raw: unknown): PromotionPackage | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return { id, name: str(raw.name, 'Package'), description: str(raw.description), durationDays: num(raw.durationDays), feeUgx: num(raw.feeUgx), pointsCost: num(raw.pointsCost) };
}

export function normalizePromotionConfig(raw: unknown): PromotionConfig {
  const r = isObj(raw) ? raw : {};
  const networks = isObj(r.networks) ? r.networks : {};
  const points = isObj(r.points) ? r.points : {};
  return {
    enabled: r.enabled === undefined ? true : bool(r.enabled),
    packages: (Array.isArray(r.packages) ? r.packages : []).map(normalizePackage).filter((p): p is PromotionPackage => p !== null),
    networks: { mtn: bool(networks.mtn), airtel: bool(networks.airtel) },
    points: { enabled: bool(points.enabled), redeemThreshold: num(points.redeemThreshold) },
    payWindowHours: num(r.payWindowHours),
  };
}

export function normalizePromotionApplication(raw: unknown): PromotionApplication | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  const shop = isObj(raw.shop) ? { name: str(raw.shop.name), slug: str(raw.shop.slug) } : null;
  const paidWith = (['momo', 'points', 'free', 'manual'] as const).find((p) => p === raw.paidWith) ?? null;
  return {
    id,
    ref: str(raw.ref),
    // An unknown status is kept as sent (the screens show a neutral label for it) rather than guessed.
    status: (PROMOTION_STATUSES.find((x) => x === raw.status) ?? str(raw.status, 'pending_review')) as PromotionApplication['status'],
    title: str(raw.title),
    description: str(raw.description),
    productUrl: str(raw.productUrl),
    shop,
    package: normalizePackage(raw.package),
    feeUgx: num(raw.feeUgx),
    pointsCost: num(raw.pointsCost),
    payBy: strOrNull(raw.payBy),
    paidWith,
    paidAt: strOrNull(raw.paidAt),
    startsAt: strOrNull(raw.startsAt),
    endsAt: strOrNull(raw.endsAt),
    reviewNote: str(raw.reviewNote),
    clicks: num(raw.clicks),
    createdAt: str(raw.createdAt, new Date(0).toISOString()),
  };
}

export function normalizePromotionApplications(raw: unknown): PromotionApplication[] {
  const seen = new Set<string>();
  const out: PromotionApplication[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const a = normalizePromotionApplication(item);
    if (a && !seen.has(a.id)) {
      seen.add(a.id);
      out.push(a);
    }
  }
  return out;
}

function normalizePayment(raw: unknown): PromotionPayment | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return {
    id,
    ref: str(raw.ref),
    provider: str(raw.provider),
    phone: str(raw.phone),
    amountUgx: num(raw.amountUgx),
    status: (PAYMENT_STATUSES.find((x) => x === raw.status) ?? 'failed') as PromotionPayment['status'],
    failureReason: str(raw.failureReason),
    expiresAt: str(raw.expiresAt, new Date(0).toISOString()),
    createdAt: str(raw.createdAt, new Date(0).toISOString()),
  };
}

/** `null` when there is no usable application in the response; the API layer turns that into a readable error. */
export function normalizePromotionDetail(raw: unknown): PromotionDetail | null {
  const r = isObj(raw) ? raw : {};
  const application = normalizePromotionApplication(r.application);
  if (!application) return null;
  const points = isObj(r.points) ? r.points : {};
  const detail: PromotionDetail = {
    application,
    events: (Array.isArray(r.events) ? r.events : []).filter(isObj).map((e) => ({
      id: str(e.id),
      type: str(e.type),
      label: str(e.label),
      actor: str(e.actor),
      detail: str(e.detail),
      createdAt: str(e.createdAt, new Date(0).toISOString()),
    })),
    payments: (Array.isArray(r.payments) ? r.payments : []).map(normalizePayment).filter((p): p is PromotionPayment => p !== null),
    points: { available: num(points.available), redeemThreshold: num(points.redeemThreshold), canPay: bool(points.canPay) },
  };
  const payment = normalizePayment(r.payment);
  if (payment) detail.payment = payment;
  if (r.unconfirmed !== undefined) detail.unconfirmed = bool(r.unconfirmed);
  return detail;
}

// ------------------------------------------------------------------ products, sites, saved items
export function normalizeSites(raw: unknown): SiteInfo[] {
  const out: SiteInfo[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    if (!isObj(s) || !str(s.baseUrl).trim()) continue;
    out.push({ id: str(s.id), name: str(s.name) || str(s.baseUrl), slug: str(s.slug), baseUrl: str(s.baseUrl), country: str(s.country), currency: str(s.currency) });
  }
  return out;
}

export function normalizePins(raw: unknown): ProductPin[] {
  const out: ProductPin[] = [];
  for (const p of Array.isArray(raw) ? raw : []) {
    if (!isObj(p) || !str(p.url).trim()) continue;
    const pin: ProductPin = { url: str(p.url), title: str(p.title), startMs: Math.max(0, num(p.startMs)), endMs: numOrNull(p.endMs) };
    if (p.x !== undefined) pin.x = numOrNull(p.x);
    if (p.y !== undefined) pin.y = numOrNull(p.y);
    out.push(pin);
  }
  return out;
}

export function normalizeSuggestions(raw: unknown): ProductSuggestion[] {
  const seen = new Set<string>();
  const out: ProductSuggestion[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    if (!isObj(s)) continue;
    const url = str(s.url).trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const startMs = Math.max(0, num(s.startMs));
    out.push({ title: str(s.title), url, image: str(s.image), price: str(s.price), startMs, endMs: Math.max(startMs, num(s.endMs, startMs)) });
  }
  return out;
}

export function normalizeSavedItems(raw: unknown): SavedItem[] {
  const seen = new Set<string>();
  const out: SavedItem[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    if (!isObj(s)) continue;
    const id = str(s.id).trim();
    const url = str(s.url).trim();
    if (!id || !url || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, title: str(s.title), url, host: str(s.host), site: str(s.site), videoId: strOrNull(s.videoId), videoTitle: strOrNull(s.videoTitle), poster: strOrNull(s.poster), createdAt: str(s.createdAt, new Date(0).toISOString()) });
  }
  return out;
}

// ------------------------------------------------------------------ comments
export function normalizeComments(raw: unknown): Comment[] {
  const seen = new Set<string>();
  const out: Comment[] = [];
  for (const c of Array.isArray(raw) ? raw : []) {
    if (!isObj(c)) continue;
    const id = str(c.id).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      ...(c as object),
      id,
      videoId: str(c.videoId),
      author: str(c.author, 'Guest'),
      text: str(c.text),
      createdAt: str(c.createdAt, new Date(0).toISOString()),
      likes: num(c.likes),
      liked: bool(c.liked),
    } as Comment);
  }
  return out;
}

// ------------------------------------------------------------------ accounts
export function normalizeAccounts(raw: unknown): AccountSummary[] {
  const seen = new Set<string>();
  const out: AccountSummary[] = [];
  for (const a of Array.isArray(raw) ? raw : []) {
    if (!isObj(a)) continue;
    const handle = str(a.handle).trim();
    if (!handle || seen.has(handle)) continue;
    seen.add(handle);
    out.push({
      ...(a as object),
      handle,
      displayName: strOrNull(a.displayName),
      avatar: strOrNull(a.avatar),
      bio: strOrNull(a.bio),
      videoCount: num(a.videoCount),
      totalLikes: num(a.totalLikes),
      followersCount: num(a.followersCount),
    } as AccountSummary);
  }
  return out;
}
