import type { Video, Comment, AccountSummary, PromotionDetail, ProductPin, SiteConfig } from './types';
import { fetchWithTimeout, isNetworkError } from './lib/net';
import { setOffline } from './state/network';
import { API_BASE } from './config';
import { buildApiUrl } from './lib/apiBase';
import { describeBadSuccessBody, describeHttpFailure, hostLabel } from './lib/httpError';
import { getSessionId } from './lib/session';
import {
  normalizeAccounts,
  normalizeComments,
  normalizeCursor,
  normalizeFrameResponse,
  normalizeHashtags,
  normalizeMarketplaceResponse,
  normalizeNotifications,
  normalizePins,
  normalizeCheckIn,
  normalizePointsSummary,
  normalizePromotionApplications,
  normalizePromotionConfig,
  normalizePromotionDetail,
  normalizeSavedItems,
  normalizeSites,
  normalizeSuggestions,
  normalizeVideo,
  normalizeVideos,
  pluck,
  shape,
} from './lib/normalize';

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

/** Plain GETs currently on the wire, so two screens asking for the same thing at once cost one request. */
const inFlightGets = new Map<string, Promise<unknown>>();

function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const shareable = (options.method ?? 'GET').toUpperCase() === 'GET' && !options.body && !options.headers && !options.signal;
  if (!shareable) return send<T>(path, options);
  // Keyed by session as well, so a request made after signing in never reuses one made before.
  const key = `${getSessionId()} ${path}`;
  const pending = inFlightGets.get(key);
  if (pending) return pending as Promise<T>;
  const promise = send<T>(path, options).finally(() => inFlightGets.delete(key));
  inFlightGets.set(key, promise);
  return promise;
}

async function send<T>(path: string, options: RequestInit): Promise<T> {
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

/** `path` with the paging cursor appended when there is one. */
const withCursor = (path: string, cursor?: string | null): string => (cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path);

// What each list endpoint is allowed to hand to the screens (see lib/normalize).
const videoList = shape({ videos: normalizeVideos });
const videoPage = shape({ videos: normalizeVideos, nextCursor: normalizeCursor });
const hashtagList = shape({ hashtags: normalizeHashtags });
const commentList = shape({ comments: normalizeComments });
const replyList = shape({ replies: normalizeComments });
const accountList = shape({ accounts: normalizeAccounts });
const savedItemList = shape({ items: normalizeSavedItems });
const siteList = shape({ sites: normalizeSites });
const pinList = shape({ products: normalizePins });
const suggestionList = shape({ suggestions: normalizeSuggestions });
const promotionList = shape({ applications: normalizePromotionApplications });

/** A promotion response without a usable application is an error the sheet can show, not a crash. */
function asPromotionDetail(raw: unknown): PromotionDetail {
  const detail = normalizePromotionDetail(raw);
  if (!detail) throw new ApiError('That application is not available.', { path: '/api/promotions' });
  return detail;
}

export const api = {
  // Responses are normalised (lib/normalize): lists are always arrays of complete rows, so a partial or malformed row
  // from the server can never crash the feed, Trending, New videos, search or a hashtag page.
  listVideos: (cursor?: string | null) => request<unknown>(withCursor('/api/videos', cursor)).then(videoPage),
  /** Personalised feed: ranked for this viewer from what they like, save, follow and watch. No paging. */
  getForYouVideos: () =>
    request<unknown>('/api/videos/for-you')
      .then(videoList)
      .catch((err) => {
        // An older server has no For You route and answers 404: show Trending instead of an error.
        if (err instanceof ApiError && err.status === 404) return request<unknown>('/api/videos/trending').then(videoList);
        throw err;
      }),
  /** Tells the For You feed to stop showing this video and to learn from it. */
  notInterested: (id: string) => request<{ dismissed: boolean }>(`/api/videos/${id}/not-interested`, { method: 'POST' }),
  /** Erases what the For You feed has learned about this viewer. */
  resetRecommendations: () => request<{ reset: boolean }>('/api/videos/for-you/interests', { method: 'DELETE' }),
  getTrendingVideos: () => request<unknown>('/api/videos/trending').then(videoList),
  searchVideos: (q: string) => request<unknown>(`/api/videos/search?q=${encodeURIComponent(q)}`).then(videoList),
  getHashtagVideos: (tag: string, cursor?: string | null) =>
    request<unknown>(withCursor(`/api/videos/hashtag/${encodeURIComponent(tag)}`, cursor)).then((r) => {
      const echoed = pluck(r, 'tag');
      return { ...videoPage(r), tag: typeof echoed === 'string' && echoed ? echoed : tag };
    }),
  getTrendingHashtags: () => request<unknown>('/api/videos/hashtags/trending').then(hashtagList),
  getVideo: (id: string) =>
    request<unknown>(`/api/videos/${id}`).then((r): { video: Video } => {
      const video = normalizeVideo(pluck(r, 'video'));
      if (!video) throw new ApiError('This video is not available.', { path: `/api/videos/${id}` });
      return { video };
    }),
  reportVideo: (id: string, reason: 'spam' | 'inappropriate' | 'copyright' | 'other') =>
    request<{ reported: boolean }>(`/api/videos/${id}/report`, json('POST', { reason })),
  /** Counts one view per session per video (server de-duplicates). Fire-and-forget. */
  recordView: (id: string) => request<{ counted: boolean }>(`/api/videos/${id}/view`, { method: 'POST' }),
  deleteVideo: (id: string) => request<void>(`/api/videos/${id}`, { method: 'DELETE' }),
  deleteComment: (videoId: string, commentId: string) => request<{ comments: number }>(`/api/videos/${videoId}/comments/${commentId}`, { method: 'DELETE' }),
  /** Logs a product tap and returns the destination with attribution params (the session id stays in a header, never a URL). */
  clickThrough: (videoId: string, target: { productId?: string; url?: string }) =>
    request<{ url: string }>('/api/attribution/click', json('POST', { videoId, ...target })),
  /** Saves a pinned product to the viewer's list. Idempotent; works for guests (no sign-in prompt). */
  saveProduct: (videoId: string, productId: string) =>
    request<{ saved: boolean; id: string; count: number }>('/api/saved-items', json('POST', { videoId, productId })),
  getSavedItems: () => request<unknown>('/api/saved-items').then(savedItemList),
  deleteSavedItem: (id: string) => request<void>(`/api/saved-items/${id}`, { method: 'DELETE' }),
  /** Batched viewing analytics (watch time, tag impressions). Best-effort; see lib/analytics.ts. */
  sendEvents: (events: unknown[]) =>
    request<{ accepted: number }>('/api/events', json('POST', { events })),
  getPoints: (cursor?: string | null) => request<unknown>(withCursor('/api/points', cursor)).then(normalizePointsSummary),
  checkInToday: () => request<{ earned: number; note: string; state: unknown }>('/api/points/check-in', { method: 'POST' }).then((r) => ({ earned: Number(r.earned) || 0, state: normalizeCheckIn(r.state) })),
  getPromotionConfig: () => request<unknown>('/api/promotions/config').then(normalizePromotionConfig),
  listPromotions: () => request<unknown>('/api/promotions').then(promotionList),
  getPromotion: (id: string) => request<unknown>(`/api/promotions/${id}`).then(asPromotionDetail),
  applyForPromotion: (body: { productUrl: string; title: string; description: string; packageId: string }) =>
    request<unknown>('/api/promotions', json('POST', body)).then(asPromotionDetail),
  cancelPromotion: (id: string) => request<unknown>(`/api/promotions/${id}/cancel`, { method: 'POST' }).then(asPromotionDetail),
  payPromotionWithPoints: (id: string) => request<unknown>(`/api/promotions/${id}/pay/points`, { method: 'POST' }).then(asPromotionDetail),
  getConfig: () => request<SiteConfig>('/api/config'),
  getSites: () => request<unknown>('/api/marketplace/sites').then(siteList),
  getMyProducts: (videoId: string) => request<unknown>(`/api/videos/${videoId}/products`).then(pinList),
  setProducts: (videoId: string, products: ProductPin[]) => request<{ products: unknown[] }>(`/api/videos/${videoId}/products`, json('PUT', { products })),
  suggestProducts: (videoId: string) => request<unknown>(`/api/videos/${videoId}/suggest-products`, { method: 'POST' }).then(suggestionList),
  /** Screenshot search: the server cuts the frame at `atMs` out of the stored video, has the AI read it, and tries nearby frames if it can't. */
  frameSearch: (videoId: string, atMs: number) =>
    request<unknown>('/api/frame-search', json('POST', { videoId, atMs: Math.max(0, Math.round(Number.isFinite(atMs) ? atMs : 0)) })).then(normalizeFrameResponse),
  shareVideo: (id: string) => request<{ shares: number }>(`/api/videos/${id}/share`, { method: 'POST' }),

  /**
   * Sends the file in ONE request that ends as soon as the file has arrived (the server processes it in the
   * background), then polls the job until it is done or failed. Neither step can hang: a stalled upload is aborted
   * after 60 s without progress, and processing reports a real percentage and an explicit ending.
   */
  uploadVideo: (
    file: LocalFile,
    title: string,
    description: string,
    onProgress?: (pct: number, info?: { phase: 'uploading' | 'processing'; stage?: string }) => void,
    trim?: TrimRange | null,
    audio?: AudioUpload | null,
    idempotencyKey?: string,
    products?: ProductPin[],
    edits?: Record<string, unknown> | null
  ): Promise<{ video: Video }> =>
    new Promise<{ jobId: string | null; video?: Video }>((resolve, reject) => {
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
      xhr.open('POST', buildApiUrl(API_BASE, '/api/videos/jobs'));
      xhr.setRequestHeader('Accept', 'application/json');
      xhr.setRequestHeader('X-Session-Id', getSessionId());
      // Same key on every retry of this upload, so a retry after a dropped connection returns the
      // video the server already created instead of posting a duplicate.
      if (idempotencyKey) xhr.setRequestHeader('X-Idempotency-Key', idempotencyKey);
      let stall: ReturnType<typeof setTimeout> | null = null;
      let stalled = false;
      const arm = () => {
        if (stall) clearTimeout(stall);
        stall = setTimeout(() => {
          stalled = true;
          xhr.abort();
        }, 60_000);
      };
      const disarm = () => {
        if (stall) clearTimeout(stall);
        stall = null;
      };
      arm();
      xhr.upload.onprogress = (e) => {
        arm();
        if (e.lengthComputable && onProgress) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100)), { phase: 'uploading', stage: 'Uploading' });
      };
      xhr.onload = () => {
        disarm();
        setOffline(false);
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            reject(new ApiError(describeBadSuccessBody({ method: 'POST', path: '/api/videos/jobs', status: xhr.status, base: API_BASE, body: xhr.responseText }), { status: xhr.status, path: '/api/videos/jobs' }));
          }
          return;
        }
        const { message, fields } = describeHttpFailure({ method: 'POST', path: '/api/videos/jobs', status: xhr.status, base: API_BASE, body: xhr.responseText });
        if (xhr.status === 401 && fields?.code === 'SIGN_IN_REQUIRED') onSignInRequired?.();
        reject(new ApiError(message, { code: fields?.code, duration: fields?.duration, maxSeconds: fields?.maxSeconds, status: xhr.status, path: '/api/videos/jobs' }));
      };
      xhr.onerror = () => {
        disarm();
        setOffline(true);
        reject(new ApiError(`POST /api/videos/jobs failed — can’t reach ${hostLabel(API_BASE)}. Check your connection and try again.`, { path: '/api/videos/jobs' }));
      };
      xhr.onabort = () => {
        disarm();
        reject(new ApiError(stalled ? 'The upload stopped moving — your connection may have dropped. Tap Retry to continue.' : 'POST /api/videos/jobs was cancelled', { path: '/api/videos/jobs' }));
      };
      xhr.send(form);
    }).then(async (accepted) => {
      if (!accepted.jobId && accepted.video) return { video: accepted.video };
      onProgress?.(0, { phase: 'processing', stage: 'Starting' });
      let lastKey = '';
      let lastChange = Date.now();
      let failures = 0;
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        let job: any;
        try {
          job = await request<any>(`/api/videos/jobs/${accepted.jobId}`);
          failures = 0;
        } catch (err) {
          if (err instanceof ApiError && err.status && err.status < 500 && err.status !== 429) throw err; // the server answered (e.g. the job is gone after a restart)
          if (++failures > 20) throw new ApiError('Lost contact with the server while your video was processing. Check your connection and tap Retry.');
          continue;
        }
        if (job?.status === 'done' && job.video) return { video: normalizeVideo(job.video) as Video };
        if (job?.status === 'error') {
          const e = job.error || {};
          throw new ApiError(e.message || 'Could not process this video', { code: e.code, duration: e.duration, maxSeconds: e.maxSeconds, status: e.httpStatus });
        }
        const stage = job?.status === 'queued' ? (job.queuePosition > 1 ? `Waiting — ${job.queuePosition - 1} ahead of you` : 'Waiting to start') : String(job?.stage || 'Processing');
        onProgress?.(Number(job?.progress) || 0, { phase: 'processing', stage });
        const key = `${job?.status}|${job?.stage}|${job?.progress}`;
        if (key !== lastKey) {
          lastKey = key;
          lastChange = Date.now();
        } else if (Date.now() - lastChange > 12 * 60 * 1000) {
          throw new ApiError('Processing is taking much longer than expected. Please try again, or use a shorter or smaller clip.');
        }
      }
    }),

  like: (id: string) => request<{ liked: boolean; likes: number }>(`/api/videos/${id}/like`, { method: 'POST' }),
  favorite: (id: string) => request<{ favorited: boolean }>(`/api/videos/${id}/favorite`, { method: 'POST' }),
  save: (id: string) => request<{ saved: boolean }>(`/api/videos/${id}/save`, { method: 'POST' }),

  getComments: (id: string) => request<unknown>(`/api/videos/${id}/comments`).then(commentList),
  getReplies: (id: string, commentId: string) => request<unknown>(`/api/videos/${id}/comments/${commentId}/replies`).then(replyList),
  likeComment: (id: string, commentId: string) =>
    request<{ liked: boolean; likes: number }>(`/api/videos/${id}/comments/${commentId}/like`, { method: 'POST' }),
  postComment: (id: string, text: string, author?: string, parentId?: string) =>
    request<{ comment: Comment; comments: number }>(`/api/videos/${id}/comments`, json('POST', { text, author, parentId })),

  marketplaceSearch: (query: string) => request<unknown>(`/api/marketplace/search?q=${encodeURIComponent(query)}`).then(normalizeMarketplaceResponse),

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

  discoverAccounts: (q?: string) => request<unknown>(`/api/accounts${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(accountList),
  getAccount: (handle: string) =>
    request<{ account?: AccountSummary; videos?: unknown } | undefined>(`/api/accounts/${encodeURIComponent(handle)}`).then((r): { account: AccountSummary; videos: Video[] } => {
      if (!r || !r.account) throw new ApiError('This account is not available.', { path: `/api/accounts/${handle}` });
      return { account: r.account, videos: normalizeVideos(r.videos) };
    }),
  followAccount: (handle: string) =>
    request<{ following: boolean; followersCount: number }>(`/api/accounts/${encodeURIComponent(handle)}/follow`, { method: 'POST' }),

  getNotifications: (cursor?: string | null) => request<unknown>(withCursor('/api/notifications', cursor)).then(normalizeNotifications),
  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  signup: (email: string, password: string) => request<AuthResult>('/api/account/signup', json('POST', { email, password })),
  login: (emailOrHandle: string, password: string) => request<AuthResult>('/api/account/login', json('POST', { emailOrHandle, password })),
  forgotPassword: (emailOrHandle: string) => request<{ message: string }>('/api/account/forgot-password', json('POST', { emailOrHandle })),
};
