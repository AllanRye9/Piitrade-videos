import type {
  Video,
  Comment,
  MarketplaceSearchResponse,
  AccountSummary,
  AppNotification,
  TrendingHashtag, SavedItem, ProductPin, ProductSuggestion, SiteInfo,
  PartnerApplicationForm, PartnerApplicationStatus, PartnerApiCheck, SiteConfig, FrameSearchResponse
} from './types';
import { API_BASE } from './config';
import { getSessionId } from './session';
import {
  normalizeAccounts,
  normalizeComments,
  normalizeCursor,
  normalizeFrameResponse,
  normalizeHashtags,
  normalizeMarketplaceResponse,
  normalizeNotifications,
  normalizePins,
  normalizeSavedItems,
  normalizeSites,
  normalizeSuggestions,
  normalizeVideo,
  normalizeVideos,
} from './safeData';

// Session, account and admin-token helpers moved to ./session; re-exported so existing imports keep working.
export { getAccountEmail, setAccountEmail, isSignedIn, getSessionId, setSessionId, resetSessionId, getAdminToken, setAdminToken } from './session';

/** An error from the backend, carrying its machine-readable `code` when it
 *  sent one (e.g. VIDEO_TOO_LONG, which opens the trim editor) and the
 *  real duration it measured. */
export class ApiError extends Error {
  code?: string;
  duration?: number;
  maxSeconds?: number;
  status?: number;
  /** The whole JSON error body, for callers that need more than the message (e.g. the partner API check's issue list). */
  body?: any;
  constructor(message: string, extra: { code?: string; duration?: number; maxSeconds?: number; status?: number; body?: any } = {}) {
    super(message);
    this.code = extra.code;
    this.duration = extra.duration;
    this.maxSeconds = extra.maxSeconds;
    this.status = extra.status;
    this.body = extra.body;
  }
}

/**
 * Anyone can watch without an account; the server answers 401 SIGN_IN_REQUIRED to a write (like, comment,
 * follow, upload…) from a guest. Every such answer raises this event so one dialog (SignInDialog) can ask
 * the person to sign in, instead of each screen showing a raw error.
 */
export const SIGN_IN_REQUIRED_EVENT = 'piitrade:sign-in-required';

export function requestSignIn() {
  window.dispatchEvent(new Event(SIGN_IN_REQUIRED_EVENT));
}

/** An audio file that replaces a video's sound. Volumes are 0–1. */
export interface AudioUpload {
  file: File;
  /** Volume of the added audio. */
  audioVolume: number;
  /** Where in the added audio to start, in seconds. */
  audioStart: number;
}

/** Where in the source video to keep, in seconds. Sent to the backend,
 *  which does the actual cut (so it works for every accepted format). */
export interface TrimRange {
  start: number;
  end: number;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      'X-Session-Id': getSessionId(),
    },
  });
  if (!res.ok) {
    // The error body may be missing, not JSON, or JSON that is not an object (null, a string…): never read it blindly.
    const parsed: unknown = await res.json().catch(() => null);
    const body: any = parsed && typeof parsed === 'object' ? parsed : { error: res.statusText };
    if (res.status === 401 && body.code === 'SIGN_IN_REQUIRED') requestSignIn();
    throw new ApiError(body.error || `Request failed: ${res.status}`, { code: body.code, status: res.status, body });
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** A JSON request body with the right header. */
const json = (method: 'POST' | 'PUT', body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** `?cursor=…` for a paged list, or nothing for the first page. */
const cursorQuery = (cursor?: string | null): string => (cursor ? `?cursor=${encodeURIComponent(cursor)}` : '');

/** Logs how long a search took and what it matched (kept from the original console output); rethrows failures. */
async function loggedSearch(label: string, run: () => Promise<MarketplaceSearchResponse>, describe: (res: MarketplaceSearchResponse) => string): Promise<MarketplaceSearchResponse> {
  const startedAt = Date.now();
  try {
    const res = await run();
    console.log(`[${label}] got ${res.results.length} result(s) in ${Date.now() - startedAt}ms${describe(res)}`);
    return res;
  } catch (err) {
    console.error(`[${label}] failed after ${Date.now() - startedAt}ms:`, err instanceof Error ? err.message : err);
    throw err;
  }
}

export const api = {
  // Lists are normalised (lib/safeData.ts): always arrays of complete rows, so a partial or malformed row from the
  // server can never crash the feed, Trending, New videos, search, a hashtag page or a profile.
  listVideos: (cursor?: string | null) =>
    request<{ videos?: unknown; nextCursor?: unknown } | undefined>(`/api/videos${cursorQuery(cursor)}`).then(
      (r): { videos: Video[]; nextCursor: string | null } => ({ videos: normalizeVideos(r?.videos), nextCursor: normalizeCursor(r?.nextCursor) })
    ),

  getTrendingVideos: () =>
    request<{ videos?: unknown } | undefined>('/api/videos/trending').then((r): { videos: Video[] } => ({ videos: normalizeVideos(r?.videos) })),

  searchVideos: (q: string) =>
    request<{ videos?: unknown } | undefined>(`/api/videos/search?q=${encodeURIComponent(q)}`).then((r): { videos: Video[] } => ({ videos: normalizeVideos(r?.videos) })),

  getHashtagVideos: (tag: string, cursor?: string | null) =>
    request<{ tag?: unknown; videos?: unknown; nextCursor?: unknown } | undefined>(
      `/api/videos/hashtag/${encodeURIComponent(tag)}${cursorQuery(cursor)}`
    ).then((r): { tag: string; videos: Video[]; nextCursor: string | null } => ({
      tag: typeof r?.tag === 'string' && r.tag ? r.tag : tag,
      videos: normalizeVideos(r?.videos),
      nextCursor: normalizeCursor(r?.nextCursor),
    })),

  getTrendingHashtags: () =>
    request<{ hashtags?: unknown } | undefined>('/api/videos/hashtags/trending').then((r): { hashtags: TrendingHashtag[] } => ({ hashtags: normalizeHashtags(r?.hashtags) })),

  reportVideo: (id: string, reason: 'spam' | 'inappropriate' | 'copyright' | 'other') =>
    request<{ reported: boolean }>(`/api/videos/${id}/report`, json('POST', { reason })),

  shareVideo: (id: string) => request<{ shares: number }>(`/api/videos/${id}/share`, { method: 'POST' }),

  getVideo: (id: string) =>
    request<{ video?: unknown } | undefined>(`/api/videos/${id}`).then((r): { video: Video } => {
      const video = normalizeVideo(r?.video);
      if (!video) throw new ApiError('This video is not available.');
      return { video };
    }),

  /** Logs a product tap and returns the destination with attribution params (the session id stays in a header, never a URL). */
  clickThrough: (videoId: string, target: { productId?: string; url?: string }) =>
    request<{ url: string }>('/api/attribution/click', json('POST', { videoId, ...target })),
  /** Saves a pinned product to the viewer's list. Idempotent; works for guests (no sign-in prompt). */
  saveProduct: (videoId: string, productId: string) =>
    request<{ saved: boolean; id: string; count: number }>('/api/saved-items', json('POST', { videoId, productId })),
  getSavedItems: () => request<{ items?: unknown } | undefined>('/api/saved-items').then((r): { items: SavedItem[] } => ({ items: normalizeSavedItems(r?.items) })),
  deleteSavedItem: (id: string) => request<void>(`/api/saved-items/${id}`, { method: 'DELETE' }),
  /** Batched viewing analytics (watch time, tag impressions). Best-effort; see analytics.ts. */
  sendEvents: (events: unknown[]) =>
    request<{ accepted: number }>('/api/events', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }) }),
  getConfig: () => request<SiteConfig>('/api/config'),
  getSites: () => request<{ sites?: unknown } | undefined>('/api/marketplace/sites').then((r): { sites: SiteInfo[] } => ({ sites: normalizeSites(r?.sites) })),

  // Partner onboarding — see backend/src/routes/partners.ts and docs/PARTNERS.md. Public; no account needed.
  applyAsPartner: (form: PartnerApplicationForm) =>
    request<{ application: PartnerApplicationStatus; statusToken: string; check: PartnerApiCheck }>('/api/partners/apply', json('POST', form)),
  getPartnerApplication: (id: string, token: string) =>
    request<{ application: PartnerApplicationStatus; partner?: { slug: string; name: string }; credentials?: { postbackSecret: string; note: string } }>(
      `/api/partners/applications/${encodeURIComponent(id)}`,
      { headers: { 'X-Application-Token': token } }
    ),
  getMyProducts: (videoId: string) =>
    request<{ products?: unknown } | undefined>(`/api/videos/${videoId}/products`).then((r): { products: ProductPin[] } => ({ products: normalizePins(r?.products) })),
  setProducts: (videoId: string, products: ProductPin[]) =>
    request<{ products: unknown[] }>(`/api/videos/${videoId}/products`, json('PUT', { products })),
  suggestProducts: (videoId: string) =>
    request<{ suggestions?: unknown } | undefined>(`/api/videos/${videoId}/suggest-products`, { method: 'POST' }).then(
      (r): { suggestions: ProductSuggestion[] } => ({ suggestions: normalizeSuggestions(r?.suggestions) })
    ),

  uploadVideo: (file: File, title: string, description: string, onProgress?: (pct: number) => void, trim?: TrimRange | null, audio?: AudioUpload | null, products?: ProductPin[], edits?: Record<string, unknown> | null) => {
    return new Promise<{ video: Video }>((resolve, reject) => {
      const form = new FormData();
      form.append('video', file);
      form.append('title', title);
      form.append('description', description);
      if (products && products.length) form.append('products', JSON.stringify(products));
      // Editor settings (cuts, speed, crop, look, text…). The server re-validates and applies them; with edits present it ignores trimStart/trimEnd.
      if (edits) form.append('edits', JSON.stringify(edits));
      if (trim) {
        // Fixed to millisecond precision so the server never sees a
        // float like 12.300000000000001.
        form.append('trimStart', trim.start.toFixed(3));
        form.append('trimEnd', trim.end.toFixed(3));
      }
      if (audio) {
        form.append('audioVolume', String(audio.audioVolume));
        form.append('audioStart', audio.audioStart.toFixed(3));
        form.append('audio', audio.file);
      }

      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${API_BASE}/api/videos`);
      xhr.setRequestHeader('X-Session-Id', getSessionId());
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(JSON.parse(xhr.responseText));
        } else {
          try {
            const body = JSON.parse(xhr.responseText);
            if (xhr.status === 401 && body.code === 'SIGN_IN_REQUIRED') requestSignIn();
            reject(new ApiError(body.error || 'Upload failed', { code: body.code, duration: body.duration, maxSeconds: body.maxSeconds, status: xhr.status }));
          } catch {
            reject(new ApiError('Upload failed'));
          }
        }
      };
      xhr.onerror = () => reject(new Error('Upload failed — network error'));
      xhr.send(form);
    });
  },

  like: (id: string) => request<{ liked: boolean; likes: number }>(`/api/videos/${id}/like`, { method: 'POST' }),
  favorite: (id: string) => request<{ favorited: boolean }>(`/api/videos/${id}/favorite`, { method: 'POST' }),
  save: (id: string) => request<{ saved: boolean }>(`/api/videos/${id}/save`, { method: 'POST' }),

  getComments: (id: string) =>
    request<{ comments?: unknown } | undefined>(`/api/videos/${id}/comments`).then((r): { comments: Comment[] } => ({ comments: normalizeComments(r?.comments) })),
  getReplies: (id: string, commentId: string) =>
    request<{ replies?: unknown } | undefined>(`/api/videos/${id}/comments/${commentId}/replies`).then((r): { replies: Comment[] } => ({ replies: normalizeComments(r?.replies) })),
  likeComment: (id: string, commentId: string) =>
    request<{ liked: boolean; likes: number }>(`/api/videos/${id}/comments/${commentId}/like`, { method: 'POST' }),
  postComment: (id: string, text: string, author?: string, parentId?: string) =>
    request<{ comment: Comment; comments: number }>(`/api/videos/${id}/comments`, json('POST', { text, author, parentId })),

  visualSearch: (imageBlob: Blob) => {
    const form = new FormData();
    form.append('image', imageBlob, 'crop.jpg');
    console.log(`[VisualSearch] POST /api/visual-search — sending ${imageBlob.size} byte ${imageBlob.type || 'image/jpeg'} selection`);
    return loggedSearch(
      'VisualSearch',
      () => request<unknown>('/api/visual-search', { method: 'POST', body: form }).then(normalizeMarketplaceResponse),
      (res) =>
        (res.identification ? ` — identified as "${res.identification}"` : ' — local catalog match (no AI identification)') +
        (res.matchedQuery && res.matchedQuery !== res.identification ? ` — matched via shortened query "${res.matchedQuery}"` : '')
    );
  },

  /** Screenshot search: the server cuts the frame at `atMs` out of the stored video, has the AI read it and, if needed, tries nearby frames. */
  frameSearch: (videoId: string, atMs: number, region?: { x: number; y: number; w: number; h: number } | null) =>
    request<unknown>('/api/frame-search', json('POST', { videoId, atMs: Math.max(0, Math.round(Number.isFinite(atMs) ? atMs : 0)), ...(region ? { region } : {}) })).then((r): FrameSearchResponse => normalizeFrameResponse(r)),

  // Manual, user-typed search — independent of the AI-identify pipeline.
  // Lets a viewer type their own words and verify directly whether the
  // marketplace carries something (or refine a poor AI identification).
  marketplaceSearch: (query: string) => {
    console.log(`[MarketplaceSearch] GET /api/marketplace/search?q=${query}`);
    return loggedSearch(
      'MarketplaceSearch',
      () => request<unknown>(`/api/marketplace/search?q=${encodeURIComponent(query)}`).then(normalizeMarketplaceResponse),
      (res) => (res.matchedQuery && res.matchedQuery !== query ? ` — matched via shortened query "${res.matchedQuery}"` : '')
    );
  },

  getProfile: () =>
    request<{ avatar: string | null; displayName: string | null; handle: string | null; bio: string | null }>('/api/profile'),

  updateProfile: (fields: { displayName?: string | null; bio?: string | null }) =>
    request<{ displayName: string | null; bio: string | null }>('/api/profile', json('PUT', fields)),

  updateHandle: (handle: string) =>
    request<{ handle: string }>('/api/profile/handle', json('PUT', { handle })),

  uploadAvatar: (file: File) => {
    const form = new FormData();
    form.append('avatar', file);
    return request<{ avatar: string }>('/api/profile/avatar', { method: 'POST', body: form });
  },

  deleteAvatar: () => request<void>('/api/profile/avatar', { method: 'DELETE' }),

  // Public account discovery — see backend/src/routes/accounts.ts.
  discoverAccounts: (q?: string) =>
    request<{ accounts?: unknown } | undefined>(`/api/accounts${q ? `?q=${encodeURIComponent(q)}` : ''}`).then((r): { accounts: AccountSummary[] } => ({ accounts: normalizeAccounts(r?.accounts) })),

  getAccount: (handle: string) =>
    request<{ account?: AccountSummary; videos?: unknown } | undefined>(`/api/accounts/${encodeURIComponent(handle)}`).then((r): { account: AccountSummary; videos: Video[] } => {
      if (!r || !r.account) throw new ApiError('This account is not available.');
      return { account: r.account, videos: normalizeVideos(r.videos) };
    }),

  followAccount: (handle: string) =>
    request<{ following: boolean; followersCount: number }>(`/api/accounts/${encodeURIComponent(handle)}/follow`, { method: 'POST' }),

  getNotifications: (cursor?: string | null) =>
    request<unknown>(`/api/notifications${cursorQuery(cursor)}`).then(
      (r): { notifications: AppNotification[]; nextCursor: string | null; unreadCount: number } => normalizeNotifications(r)
    ),

  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  // Real accounts — see backend/src/routes/account.ts. Both calls
  // return the CANONICAL sessionId for the account; callers must pass
  // it to setSessionId() (exported above) to actually adopt it, which
  // is what makes the account's existing videos/handle show up.
  signup: (email: string, password: string) =>
    request<{ sessionId: string; email: string; handle: string | null; displayName: string | null; avatar: string | null; bio: string | null }>(
      '/api/account/signup',
      json('POST', { email, password })
    ),

  login: (emailOrHandle: string, password: string) =>
    request<{ sessionId: string; email: string; handle: string | null; displayName: string | null; avatar: string | null; bio: string | null }>(
      '/api/account/login',
      json('POST', { emailOrHandle, password })
    ),

  forgotPassword: (emailOrHandle: string) =>
    request<{ message: string }>('/api/account/forgot-password', json('POST', { emailOrHandle })),

  resetPassword: (token: string, password: string) =>
    request<{ reset: boolean }>('/api/account/reset-password', json('POST', { token, password })),
};
