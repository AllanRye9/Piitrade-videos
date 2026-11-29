import type { SavedItem, Video, Comment, MarketplaceSearchResponse, AccountSummary, AppNotification, TrendingHashtag, PointsSummary, Earnings, PromotionConfig, PromotionApplication, PromotionDetail, MomoNetwork, ProductPin, ProductSuggestion, SiteInfo, SiteConfig, FrameSearchResponse } from './types';
import { fetchWithTimeout, isNetworkError } from './lib/net';
import { setOffline } from './state/network';
import { API_BASE } from './config';
import { buildApiUrl } from './lib/apiBase';
import { describeBadSuccessBody, describeHttpFailure, hostLabel } from './lib/httpError';
import { getSessionId } from './lib/session';

export class ApiError extends Error {
  code?: string;
  duration?: number;
  maxSeconds?: number;
  status?: number;
  path?: string;
  constructor(message: string, extra: { code?: string; duration?: number; maxSeconds?: number; status?: number; path?: string } = {}) {
    super(message);
    this.code = extra.code;
    this.duration = extra.duration;
    this.maxSeconds = extra.maxSeconds;
    this.status = extra.status;
    this.path = extra.path;
  }
}

/** A local file picked on the device, in the shape React Native's FormData expects. */
export interface LocalFile {
  uri: string;
  name: string;
  type: string;
}

export interface AudioUpload {
  file: LocalFile;
  audioVolume: number;
  audioStart: number;
}

export interface TrimRange {
  start: number;
  end: number;
}

type AuthResult = { sessionId: string; email: string; handle: string | null; displayName: string | null; avatar: string | null; bio: string | null };

let onSignInRequired: (() => void) | null = null;
/** The app registers a handler that opens the sign-in popup when the server says a write needs an account. */
export function setSignInRequiredHandler(fn: (() => void) | null) {
  onSignInRequired = fn;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  let res: Response;
  try {
    res = await fetchWithTimeout(fetch, buildApiUrl(API_BASE, cleanPath), {
      ...options,
      headers: { Accept: 'application/json', ...(options.headers || {}), 'X-Session-Id': getSessionId() },
    });
  } catch (err) {
    if (isNetworkError(err)) setOffline(true);
    throw err;
  }
  setOffline(false); // the server answered (even with an error status), so we're online
  // Read the body once as text: an error from a wrong or misrouted server is an HTML page, and the text is
  // what lets us say so instead of failing with a bare "JSON Parse error".
  const text = await res.text().catch(() => '');
  if (!res.ok) {
    const { message, fields } = describeHttpFailure({ method, path: cleanPath, status: res.status, base: API_BASE, body: text });
    if (res.status === 401 && fields?.code === 'SIGN_IN_REQUIRED') onSignInRequired?.();
    throw new ApiError(message, { status: res.status, path: cleanPath, code: fields?.code });
  }
  if (res.status === 204 || text.trim() === '') return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(describeBadSuccessBody({ method, path: cleanPath, status: res.status, base: API_BASE, body: text }), { status: res.status, path: cleanPath });
  }
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const api = {
  listVideos: (cursor?: string | null) =>
    request<{ videos: Video[]; nextCursor: string | null }>(`/api/videos${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
  getTrendingVideos: () => request<{ videos: Video[] }>('/api/videos/trending'),
  searchVideos: (q: string) => request<{ videos: Video[] }>(`/api/videos/search?q=${encodeURIComponent(q)}`),
  getHashtagVideos: (tag: string, cursor?: string | null) =>
    request<{ tag: string; videos: Video[]; nextCursor: string | null }>(
      `/api/videos/hashtag/${encodeURIComponent(tag)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`
    ),
  getTrendingHashtags: () => request<{ hashtags: TrendingHashtag[] }>('/api/videos/hashtags/trending'),
  getVideo: (id: string) => request<{ video: Video }>(`/api/videos/${id}`),
  reportVideo: (id: string, reason: 'spam' | 'inappropriate' | 'copyright' | 'other') =>
    request<{ reported: boolean }>(`/api/videos/${id}/report`, json('POST', { reason })),
  /** Counts one view per session per video (server de-duplicates). Fire-and-forget. */
  recordView: (id: string) => request<{ counted: boolean }>(`/api/videos/${id}/view`, { method: 'POST' }),
  deleteVideo: (id: string) => request<void>(`/api/videos/${id}`, { method: 'DELETE' }),
  deleteComment: (videoId: string, commentId: string) => request<{ comments: number }>(`/api/videos/${videoId}/comments/${commentId}`, { method: 'DELETE' }),
  /** Logs a product tap and returns the destination with attribution params (the session id stays in a header, never a URL). */
  clickThrough: (videoId: string, target: { productId?: string; url?: string }) =>
    request<{ url: string }>('/api/attribution/click', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId, ...target }) }),
  /** Saves a pinned product to the viewer's list. Idempotent; works for guests (no sign-in prompt). */
  saveProduct: (videoId: string, productId: string) =>
    request<{ saved: boolean; id: string; count: number }>('/api/saved-items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId, productId }) }),
  getSavedItems: () => request<{ items: SavedItem[] }>('/api/saved-items'),
  deleteSavedItem: (id: string) => request<void>(`/api/saved-items/${id}`, { method: 'DELETE' }),
  /** Batched viewing analytics (watch time, tag impressions). Best-effort; see lib/analytics.ts. */
  sendEvents: (events: unknown[]) =>
    request<{ accepted: number }>('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events }) }),
  getPoints: (cursor?: string | null) => request<PointsSummary>(`/api/points${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`),
  getEarnings: () => request<Earnings>('/api/attribution/earnings'),
  getPromotionConfig: () => request<PromotionConfig>('/api/promotions/config'),
  listPromotions: () => request<{ applications: PromotionApplication[] }>('/api/promotions'),
  getPromotion: (id: string) => request<PromotionDetail>(`/api/promotions/${id}`),
  applyForPromotion: (body: { productUrl: string; title: string; description: string; packageId: string }) =>
    request<PromotionDetail>('/api/promotions', json('POST', body)),
  cancelPromotion: (id: string) => request<PromotionDetail>(`/api/promotions/${id}/cancel`, { method: 'POST' }),
  payPromotionWithPoints: (id: string) => request<PromotionDetail>(`/api/promotions/${id}/pay/points`, { method: 'POST' }),
  payPromotionWithMomo: (id: string, network: MomoNetwork, phone: string) =>
    request<PromotionDetail>(`/api/promotions/${id}/pay/momo`, json('POST', { network, phone })),
  /** "I approved it on my phone": asks the server to check with MTN/Airtel now. */
  refreshPromotion: (id: string) => request<PromotionDetail>(`/api/promotions/${id}/refresh`, { method: 'POST' }),
  getConfig: () => request<SiteConfig>('/api/config'),
  getSites: () => request<{ sites: SiteInfo[] }>('/api/marketplace/sites'),
  getMyProducts: (videoId: string) => request<{ products: ProductPin[] }>(`/api/videos/${videoId}/products`),
  setProducts: (videoId: string, products: ProductPin[]) => request<{ products: unknown[] }>(`/api/videos/${videoId}/products`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ products }) }),
  suggestProducts: (videoId: string) => request<{ suggestions: ProductSuggestion[] }>(`/api/videos/${videoId}/suggest-products`, { method: 'POST' }),
  /** Screenshot search: the server cuts the frame at `atMs` out of the stored video, has the AI read it, and tries nearby frames if it can't. */
  frameSearch: (videoId: string, atMs: number) =>
    request<FrameSearchResponse>('/api/frame-search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ videoId, atMs: Math.max(0, Math.round(atMs)) }) }),
  shareVideo: (id: string) => request<{ shares: number }>(`/api/videos/${id}/share`, { method: 'POST' }),

  uploadVideo: (
    file: LocalFile,
    title: string,
    description: string,
    onProgress?: (pct: number) => void,
    trim?: TrimRange | null,
    audio?: AudioUpload | null,
    idempotencyKey?: string,
    products?: ProductPin[],
    edits?: Record<string, unknown> | null
  ) =>
    new Promise<{ video: Video }>((resolve, reject) => {
      const form = new FormData();
      // React Native's FormData accepts { uri, name, type } and streams the file from disk.
      form.append('video', file as unknown as Blob);
      form.append('title', title);
      form.append('description', description);
      if (products && products.length) form.append('products', JSON.stringify(products));
      // Editor settings (cuts, speed, crop, look, text…); the server re-validates and renders them. With edits present it ignores trimStart/trimEnd.
      if (edits) form.append('edits', JSON.stringify(edits));
      if (trim) {
        form.append('trimStart', trim.start.toFixed(3));
        form.append('trimEnd', trim.end.toFixed(3));
      }
      if (audio) {
        form.append('audioVolume', String(audio.audioVolume));
        form.append('audioStart', audio.audioStart.toFixed(3));
        form.append('audio', audio.file as unknown as Blob);
      }
      const xhr = new XMLHttpRequest();
      xhr.open('POST', buildApiUrl(API_BASE, '/api/videos'));
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('X-Session-Id', getSessionId());
      // Same key on every retry of this upload, so a retry after a dropped connection returns the
      // video the server already created instead of posting a duplicate.
      if (idempotencyKey) xhr.setRequestHeader('X-Idempotency-Key', idempotencyKey);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        setOffline(false);
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new ApiError(describeBadSuccessBody({ method: 'POST', path: '/api/videos', status: xhr.status, base: API_BASE, body: xhr.responseText }), { status: xhr.status, path: '/api/videos' }));
          }
          return;
        }
        const { message, fields } = describeHttpFailure({ method: 'POST', path: '/api/videos', status: xhr.status, base: API_BASE, body: xhr.responseText });
        if (xhr.status === 401 && fields?.code === 'SIGN_IN_REQUIRED') onSignInRequired?.();
        reject(new ApiError(message, { code: fields?.code, duration: fields?.duration, maxSeconds: fields?.maxSeconds, status: xhr.status, path: '/api/videos' }));
      };
      xhr.onerror = () => {
        setOffline(true);
        reject(new ApiError(`POST /api/videos failed — can’t reach ${hostLabel(API_BASE)}. Check your connection and try again.`, { path: '/api/videos' }));
      };
      xhr.onabort = () => reject(new ApiError('POST /api/videos was cancelled', { path: '/api/videos' }));
      xhr.send(form);
    }),

  like: (id: string) => request<{ liked: boolean; likes: number }>(`/api/videos/${id}/like`, { method: 'POST' }),
  favorite: (id: string) => request<{ favorited: boolean }>(`/api/videos/${id}/favorite`, { method: 'POST' }),
  save: (id: string) => request<{ saved: boolean }>(`/api/videos/${id}/save`, { method: 'POST' }),

  getComments: (id: string) => request<{ comments: Comment[] }>(`/api/videos/${id}/comments`),
  getReplies: (id: string, commentId: string) => request<{ replies: Comment[] }>(`/api/videos/${id}/comments/${commentId}/replies`),
  likeComment: (id: string, commentId: string) =>
    request<{ liked: boolean; likes: number }>(`/api/videos/${id}/comments/${commentId}/like`, { method: 'POST' }),
  postComment: (id: string, text: string, author?: string, parentId?: string) =>
    request<{ comment: Comment; comments: number }>(`/api/videos/${id}/comments`, json('POST', { text, author, parentId })),

  marketplaceSearch: (query: string) => request<MarketplaceSearchResponse>(`/api/marketplace/search?q=${encodeURIComponent(query)}`),

  getProfile: () => request<{ avatar: string | null; displayName: string | null; handle: string | null; bio: string | null }>('/api/profile'),
  updateProfile: (fields: { displayName?: string | null; bio?: string | null }) =>
    request<{ displayName: string | null; bio: string | null }>('/api/profile', json('PUT', fields)),
  updateHandle: (handle: string) => request<{ handle: string }>('/api/profile/handle', json('PUT', { handle })),
  uploadAvatar: (file: LocalFile) => {
    const form = new FormData();
    form.append('avatar', file as unknown as Blob);
    return request<{ avatar: string }>('/api/profile/avatar', { method: 'POST', body: form });
  },
  deleteAvatar: () => request<void>('/api/profile/avatar', { method: 'DELETE' }),

  discoverAccounts: (q?: string) => request<{ accounts: AccountSummary[] }>(`/api/accounts${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getAccount: (handle: string) => request<{ account: AccountSummary; videos: Video[] }>(`/api/accounts/${encodeURIComponent(handle)}`),
  followAccount: (handle: string) =>
    request<{ following: boolean; followersCount: number }>(`/api/accounts/${encodeURIComponent(handle)}/follow`, { method: 'POST' }),

  getNotifications: (cursor?: string | null) =>
    request<{ notifications: AppNotification[]; nextCursor: string | null; unreadCount: number }>(
      `/api/notifications${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`
    ),
  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  signup: (email: string, password: string) => request<AuthResult>('/api/account/signup', json('POST', { email, password })),
  login: (emailOrHandle: string, password: string) => request<AuthResult>('/api/account/login', json('POST', { emailOrHandle, password })),
  forgotPassword: (emailOrHandle: string) => request<{ message: string }>('/api/account/forgot-password', json('POST', { emailOrHandle })),
};
