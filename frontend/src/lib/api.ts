import type {
  Video,
  Comment,
  MarketplaceSearchResponse,
  AccountSummary,
  ProductPin,
  PartnerApplicationForm, PartnerApplicationStatus, PartnerApiCheck, SiteConfig
} from './types';
import { API_BASE } from './config';
import { ChunkError, forgetUpload, uploadInChunks } from './chunkUpload';
import { trackAction } from './visitTracking';
import type { ChunkIO } from './chunkUpload';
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
  pluck,
  shape,
} from './normalize';

/**
 * Browser storage can throw (Safari private mode, storage blocked by a setting, quota full). These helpers fall back to
 * memory for the life of the page, so a request or a render never fails just because storage is unavailable.
 */
const memoryStore = new Map<string, string>();
function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return memoryStore.get(key) ?? null;
  }
}
function writeKey(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    if (value === null) memoryStore.delete(key);
    else memoryStore.set(key, value);
  }
}

const SESSION_KEY = 'piitrade_session_id';
const ADMIN_TOKEN_KEY = 'piitrade_admin_token';
const ACCOUNT_EMAIL_KEY = 'piitrade_account_email';

/** The signed-up email for this session, if any — purely a local UI
 *  flag ("Signed in as …" vs "Sign up / Log in" in Settings); the
 *  server never reads this back, only X-Session-Id. */
export function getAccountEmail(): string | null {
  return readKey(ACCOUNT_EMAIL_KEY);
}

export function setAccountEmail(email: string | null) {
  writeKey(ACCOUNT_EMAIL_KEY, email || null);
}

/**
 * `crypto.randomUUID()` is only available in secure contexts (HTTPS)
 * on fairly recent browsers (Safari 15.4+, Chrome/Edge 92+, Firefox
 * 95+) — older engines, and plain-HTTP local/LAN testing, don't have
 * it. This falls back to `crypto.getRandomValues` (near-universal),
 * and finally to `Math.random` so the app still works end-to-end
 * everywhere rather than throwing on session creation.
 */
function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function getSessionId(): string {
  let id = readKey(SESSION_KEY);
  if (!id) {
    id = generateUUID();
    writeKey(SESSION_KEY, id);
  }
  return id;
}

/**
 * Adopts `id` as this browser's X-Session-Id from now on — used after
 * a successful login (see api.login below), where the server returns
 * the CANONICAL sessionId for that account (the one its videos/handle
 * are actually attached to), which is usually not the id this browser
 * had been using. Every other request already just reads whatever's
 * in SESSION_KEY, so nothing else needs to change for the switch to
 * take effect.
 */
/**
 * Starts a brand-new, unlinked anonymous session — used by sign-out
 * (see ProfileSettings) so a signed-out browser genuinely stops being
 * the previous account's identity. This matters more than it sounds:
 * without it, X-Session-Id keeps pointing at the account's canonical,
 * already-userId-linked SessionProfile even after "signing out" — and
 * signing up again from that same browser would silently re-point
 * that SAME SessionProfile (with its existing handle and videos) onto
 * the new account, since SessionProfile.userId is a plain update keyed
 * on sessionId. Generating a fresh id here is what actually severs
 * that link.
 */
export function resetSessionId(): string {
  const id = generateUUID();
  writeKey(SESSION_KEY, id);
  return id;
}

export function setSessionId(id: string) {
  writeKey(SESSION_KEY, id);
}

export function getAdminToken(): string | null {
  return readKey(ADMIN_TOKEN_KEY);
}

export function setAdminToken(token: string | null) {
  writeKey(ADMIN_TOKEN_KEY, token || null);
}

/** An error from the backend, carrying its machine-readable `code` when it
 *  sent one (e.g. VIDEO_TOO_LONG, which opens the trim editor) and the
 *  real duration it measured. */
export type LegalSlug = 'terms' | 'privacy' | 'dmca';
export interface LegalPageContent { title: string; lastUpdated: string; body: string }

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
  trackAction('signin_open');
  window.dispatchEvent(new Event(SIGN_IN_REQUIRED_EVENT));
}

export function isSignedIn(): boolean {
  return !!getAccountEmail();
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

/** Plain GETs currently on the wire, so two parts of a page asking for the same thing at once cost one request. */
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

// A request that gets no answer at all (dropped mobile data, a stalled proxy) would leave a screen on its loading
// state forever. Plain JSON calls give up after this long; uploads (FormData bodies) and callers that pass their own
// signal manage their own time.
const REQUEST_TIMEOUT_MS = 30_000;

async function send<T>(path: string, options: RequestInit): Promise<T> {
  const ownSignal = !options.signal && !(typeof FormData !== 'undefined' && options.body instanceof FormData);
  const controller = ownSignal ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS) : null;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
      headers: {
        ...(options.headers || {}),
        'X-Session-Id': getSessionId(),
      },
    });
  } catch (err) {
    if (controller?.signal.aborted) throw new ApiError('The server took too long to answer. Check your connection and try again.', { status: 0 });
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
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

/** Request options for a JSON body. */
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

/** The home page's first request, started by index.html before the app loaded (see there). Usable once, for the same session. */
function takeEarlyFeed(): Promise<unknown> | null {
  const w = window as unknown as { __piiFeed?: { sid: string; p: Promise<unknown> } };
  const early = w.__piiFeed;
  w.__piiFeed = undefined;
  if (!early) return null;
  return early.sid === '' || early.sid === getSessionId() ? early.p : null;
}

/** Extra detail about where an upload is, beside its percentage. */
export interface UploadProgressInfo {
  phase: 'uploading' | 'processing';
  stage?: string;
}

/** Runs a request again a few times when the network (not the server's answer) is what failed. */
async function withRetries<T>(fn: () => Promise<T>, delays: number[] = [1000, 3000, 8000, 15000]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const networkFailure = !(err instanceof ApiError) && err instanceof TypeError;
      const serverBusy = err instanceof ApiError && (err.status === 502 || err.status === 503 || err.status === 504) && err.code !== 'MAINTENANCE';
      if (!(networkFailure || serverBusy) || attempt >= delays.length) throw err;
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
}

/** Sends one piece with real progress, and notices when a piece stops moving so it can be sent again. */
function putPiece(uploadId: string, index: number, piece: Blob, onBytes: (sent: number) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${API_BASE}/api/videos/uploads/${uploadId}/chunks/${index}`);
    xhr.setRequestHeader('X-Session-Id', getSessionId());
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    let stall: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (stall) clearTimeout(stall);
      stall = setTimeout(() => xhr.abort(), 45_000);
    };
    const disarm = () => {
      if (stall) clearTimeout(stall);
      stall = null;
    };
    arm();
    xhr.upload.onprogress = (e) => {
      arm();
      if (e.lengthComputable) onBytes(e.loaded);
    };
    xhr.onload = () => {
      disarm();
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status === 401 && body?.code === 'SIGN_IN_REQUIRED') requestSignIn();
      const retryable = xhr.status === 408 || xhr.status === 429 || xhr.status >= 500 || body?.code === 'CHUNK_INTERRUPTED';
      reject(new ChunkError(body?.error || `Upload failed (${xhr.status})`, retryable, body?.code));
    };
    xhr.onerror = () => {
      disarm();
      reject(new ChunkError('Network error — retrying', true));
    };
    xhr.onabort = () => {
      disarm();
      reject(new ChunkError('The connection stalled — retrying', true));
    };
    xhr.send(piece);
  });
}

const chunkIO: ChunkIO = {
  start: (fileName, size, kind) =>
    withRetries(() => request<{ uploadId: string; chunkSize: number; totalChunks: number }>('/api/videos/uploads', json('POST', { fileName, size, kind }))).catch((err) => {
      if (err instanceof ApiError) throw new ApiError(err.message, { code: err.code, status: err.status, body: err.body });
      throw err;
    }),
  status: async (uploadId) => {
    try {
      return await request<{ received: number[]; chunkSize: number; totalChunks: number; size: number }>(`/api/videos/uploads/${uploadId}`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'UPLOAD_NOT_FOUND') throw new ChunkError(err.message, false, 'UPLOAD_NOT_FOUND');
      if (err instanceof ApiError) throw new ChunkError(err.message, false, err.code);
      throw new ChunkError('Network error', true);
    }
  },
  put: putPiece,
};

/** Polls the server's processing job until it finishes, fails, or stops making progress. */
async function pollVideoJob(jobId: string, onUpdate: (pct: number, stage: string) => void): Promise<{ video: Video }> {
  let lastChange = Date.now();
  let lastKey = '';
  let failures = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1200));
    let job: any;
    try {
      job = await request<any>(`/api/videos/jobs/${jobId}`);
      failures = 0;
    } catch (err) {
      if (err instanceof ApiError) throw err; // the server answered with a failure (e.g. JOB_NOT_FOUND after a restart)
      if (++failures > 25) throw new ApiError('Lost contact with the server while your video was processing. Check your connection and retry.');
      continue;
    }
    if (job.status === 'done' && job.video) return { video: job.video as Video };
    if (job.status === 'error') {
      const e = job.error || {};
      throw new ApiError(e.message || 'Could not process this video', { code: e.code, duration: e.duration, maxSeconds: e.maxSeconds, status: e.httpStatus });
    }
    const stage = job.status === 'queued' ? (job.queuePosition > 1 ? `Waiting — ${job.queuePosition - 1} ahead of you` : 'Waiting to start') : String(job.stage || 'Processing');
    onUpdate(Number(job.progress) || 0, stage);
    const key = `${job.status}|${job.stage}|${job.progress}`;
    if (key !== lastKey) {
      lastKey = key;
      lastChange = Date.now();
    } else if (Date.now() - lastChange > 12 * 60 * 1000) {
      throw new ApiError('Processing is taking much longer than expected. Please try again, or use a shorter or smaller clip.');
    }
  }
}

export const api = {
  // Responses are normalised (lib/normalize): lists are always arrays of complete rows, so a partial or malformed row
  // from the server can never crash the feed, Trending, New videos, search, a hashtag page or a profile.
  listVideos: (cursor?: string | null) => {
    // The first page was already requested by a tiny script in index.html while the app code loaded: use that answer
    // once (only for the same person), and fall back to a normal request if it failed or is not there.
    const early = !cursor ? takeEarlyFeed() : null;
    const normal = () => request<unknown>(withCursor('/api/videos', cursor)).then(videoPage);
    return early ? early.then(videoPage).catch(normal) : normal();
  },

  /** An admin's replacement for a legal page, or null when the built-in text applies. */
  getLegalPage: (slug: LegalSlug) =>
    request<{ custom?: boolean; title?: string; lastUpdated?: string; body?: string }>(`/api/legal/${slug}`).then((r): LegalPageContent | null =>
      r && r.custom && typeof r.body === 'string' && r.body.trim() ? { title: String(r.title || ''), lastUpdated: String(r.lastUpdated || ''), body: r.body } : null),

  getTrendingVideos: () => request<unknown>('/api/videos/trending').then(videoList),
  /** Trending re-ranked for this viewer from their likes, saves, follows and watching. No cursor, like Trending. */
  getForYouVideos: () =>
    request<unknown>('/api/videos/for-you')
      .then(videoList)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 404) return request<unknown>('/api/videos/trending').then(videoList);
        throw err;
      }),
  /** "Not interested": this video is never offered again and the feed shows less like it. */
  notInterested: (videoId: string) => request<{ ok: boolean }>(`/api/videos/${encodeURIComponent(videoId)}/not-interested`, { method: 'POST' }),
  /** "Reset recommendations": forgets everything the For You feed learned about this session. */
  resetRecommendations: () => request<{ cleared: number }>('/api/videos/for-you/interests', { method: 'DELETE' }),

  searchVideos: (q: string) => request<unknown>(`/api/videos/search?q=${encodeURIComponent(q)}`).then((r) => (trackAction('search'), videoList(r))),

  getHashtagVideos: (tag: string, cursor?: string | null) =>
    request<unknown>(withCursor(`/api/videos/hashtag/${encodeURIComponent(tag)}`, cursor)).then((r) => {
      const echoed = pluck(r, 'tag');
      return { ...videoPage(r), tag: typeof echoed === 'string' && echoed ? echoed : tag };
    }),

  getTrendingHashtags: () => request<unknown>('/api/videos/hashtags/trending').then(hashtagList),

  reportVideo: (id: string, reason: 'spam' | 'inappropriate' | 'copyright' | 'other') =>
    request<{ reported: boolean }>(`/api/videos/${id}/report`, json('POST', { reason })),

  shareVideo: (id: string) => request<{ shares: number }>(`/api/videos/${id}/share`, { method: 'POST' }).then((r) => (trackAction('share', { videoId: id }), r)),

  getVideo: (id: string) =>
    request<unknown>(`/api/videos/${id}`).then((r): { video: Video } => {
      const video = normalizeVideo(pluck(r, 'video'));
      if (!video) throw new ApiError('This video is not available.');
      return { video };
    }),

  /** Logs a product tap and returns the destination with attribution params (the session id stays in a header, never a URL). */
  clickThrough: (videoId: string, target: { productId?: string; url?: string }) =>
    request<{ url: string }>('/api/attribution/click', json('POST', { videoId, ...target })).then((r) => (trackAction('outbound', { videoId }), r)),
  /** Saves a pinned product to the viewer's list. Idempotent; works for guests (no sign-in prompt). */
  saveProduct: (videoId: string, productId: string) =>
    request<{ saved: boolean; id: string; count: number }>('/api/saved-items', json('POST', { videoId, productId })),
  getSavedItems: () => request<unknown>('/api/saved-items').then(savedItemList),
  deleteSavedItem: (id: string) => request<void>(`/api/saved-items/${id}`, { method: 'DELETE' }),
  /** Batched viewing analytics (watch time, tag impressions). Best-effort; see analytics.ts. */
  sendEvents: (events: unknown[]) =>
    request<{ accepted: number }>('/api/events', { ...json('POST', { events }), keepalive: true }),
  getConfig: () => request<SiteConfig>('/api/config'),
  getSites: () => request<unknown>('/api/marketplace/sites').then(siteList),

  // Partner onboarding — see backend/src/routes/partners.ts and docs/PARTNERS.md. Public; no account needed.
  applyAsPartner: (form: PartnerApplicationForm) =>
    request<{ application: PartnerApplicationStatus; statusToken: string; check: PartnerApiCheck }>('/api/partners/apply', json('POST', form)),
  getPartnerApplication: (id: string, token: string) =>
    request<{ application: PartnerApplicationStatus; partner?: { slug: string; name: string }; credentials?: { postbackSecret: string; note: string } }>(
      `/api/partners/applications/${encodeURIComponent(id)}`,
      { headers: { 'X-Application-Token': token } }
    ),
  getMyProducts: (videoId: string) =>
    request<unknown>(`/api/videos/${videoId}/products`).then(pinList),
  setProducts: (videoId: string, products: ProductPin[]) =>
    request<{ products: unknown[] }>(`/api/videos/${videoId}/products`, json('PUT', { products })),
  suggestProducts: (videoId: string) => request<unknown>(`/api/videos/${videoId}/suggest-products`, { method: 'POST' }).then(suggestionList),

  /**
   * Uploads a video in three steps, none of which can hang: (1) the file travels as small, retried, resumable pieces;
   * (2) one short request hands it to the server for processing; (3) progress is polled until the server says
   * done or failed. `onProgress(pct, info)` gets the upload percentage first, then the processing percentage, with
   * `info.phase` telling which one it is and `info.stage` a short description of what the server is doing.
   */
  uploadVideo: async (
    file: File,
    title: string,
    description: string,
    onProgress?: (pct: number, info?: UploadProgressInfo) => void,
    trim?: TrimRange | null,
    audio?: AudioUpload | null,
    products?: ProductPin[],
    edits?: Record<string, unknown> | null
  ): Promise<{ video: Video }> => {
    const totalBytes = file.size + (audio ? audio.file.size : 0);
    let doneBytes = 0;
    const emitUpload = (current: number) => {
      const pct = totalBytes > 0 ? Math.min(99, Math.floor(((doneBytes + current) / totalBytes) * 100)) : 0;
      onProgress?.(pct, { phase: 'uploading', stage: 'Uploading' });
    };
    emitUpload(0);

    const videoUploadId = await uploadInChunks(file, chunkIO, { kind: 'video', onBytes: (sent) => emitUpload(sent) });
    doneBytes = file.size;
    let audioUploadId: string | undefined;
    if (audio) {
      audioUploadId = await uploadInChunks(audio.file, chunkIO, { kind: 'audio', onBytes: (sent) => emitUpload(sent) });
      doneBytes += audio.file.size;
    }
    onProgress?.(100, { phase: 'uploading', stage: 'Uploaded' });

    const body: Record<string, unknown> = { videoUploadId, title, description };
    if (audioUploadId && audio) {
      body.audioUploadId = audioUploadId;
      body.audioVolume = String(audio.audioVolume);
      body.audioStart = audio.audioStart.toFixed(3);
    }
    if (products && products.length) body.products = products;
    if (edits) body.edits = edits;
    if (trim) {
      body.trimStart = trim.start.toFixed(3);
      body.trimEnd = trim.end.toFixed(3);
    }

    const accepted = await withRetries(() => request<{ jobId: string | null; status?: string; video?: Video }>('/api/videos/jobs', json('POST', body)));
    forgetUpload(file, 'video');
    if (audio) forgetUpload(audio.file, 'audio');
    if (!accepted.jobId && accepted.video) return { video: accepted.video };
    return pollVideoJob(accepted.jobId as string, (pct, stage) => onProgress?.(pct, { phase: 'processing', stage }));
  },

  like: (id: string) => request<{ liked: boolean; likes: number }>(`/api/videos/${id}/like`, { method: 'POST' }).then((r) => (r.liked && trackAction('like', { videoId: id }), r)),
  favorite: (id: string) => request<{ favorited: boolean }>(`/api/videos/${id}/favorite`, { method: 'POST' }),
  save: (id: string) => request<{ saved: boolean }>(`/api/videos/${id}/save`, { method: 'POST' }),

  getComments: (id: string) => request<unknown>(`/api/videos/${id}/comments`).then(commentList),
  getReplies: (id: string, commentId: string) => request<unknown>(`/api/videos/${id}/comments/${commentId}/replies`).then(replyList),
  likeComment: (id: string, commentId: string) =>
    request<{ liked: boolean; likes: number }>(`/api/videos/${id}/comments/${commentId}/like`, { method: 'POST' }),
  postComment: (id: string, text: string, author?: string, parentId?: string) =>
    request<{ comment: Comment; comments: number }>(`/api/videos/${id}/comments`, json('POST', { text, author, parentId })).then((r) => (trackAction('comment', { videoId: id }), r)),

  visualSearch: (imageBlob: Blob) => {
    const form = new FormData();
    form.append('image', imageBlob, 'crop.jpg');
    console.log(`[VisualSearch] POST /api/visual-search — sending ${imageBlob.size} byte ${imageBlob.type || 'image/jpeg'} selection`);
    const startedAt = Date.now();
    return request<unknown>('/api/visual-search', {
      method: 'POST',
      body: form,
    })
      .then((raw): MarketplaceSearchResponse => {
        const res = normalizeMarketplaceResponse(raw);
        console.log(
          `[VisualSearch] got ${res.results.length} result(s) in ${Date.now() - startedAt}ms` +
            (res.identification ? ` — identified as "${res.identification}"` : ' — local catalog match (no AI identification)') +
            (res.matchedQuery && res.matchedQuery !== res.identification ? ` — matched via shortened query "${res.matchedQuery}"` : '')
        );
        return res;
      })
      .catch((err) => {
        console.error(`[VisualSearch] failed after ${Date.now() - startedAt}ms:`, err instanceof Error ? err.message : err);
        throw err;
      });
  },

  /** Screenshot search: the server cuts the frame at `atMs` out of the stored video, has the AI read it and, if needed, tries nearby frames. */
  frameSearch: (videoId: string, atMs: number, region?: { x: number; y: number; w: number; h: number } | null) =>
    request<unknown>('/api/frame-search', json('POST', { videoId, atMs: Math.max(0, Math.round(Number.isFinite(atMs) ? atMs : 0)), ...(region ? { region } : {}) })).then(normalizeFrameResponse),

  // Manual, user-typed search — independent of the AI-identify pipeline.
  // Lets a viewer type their own words and verify directly whether the
  // marketplace carries something (or refine a poor AI identification).
  marketplaceSearch: (query: string) => {
    console.log(`[MarketplaceSearch] GET /api/marketplace/search?q=${query}`);
    const startedAt = Date.now();
    return request<unknown>(`/api/marketplace/search?q=${encodeURIComponent(query)}`)
      .then((raw): MarketplaceSearchResponse => {
        const res = normalizeMarketplaceResponse(raw);
        console.log(
          `[MarketplaceSearch] got ${res.results.length} result(s) in ${Date.now() - startedAt}ms` +
            (res.matchedQuery && res.matchedQuery !== query ? ` — matched via shortened query "${res.matchedQuery}"` : '')
        );
        return res;
      })
      .catch((err) => {
        console.error(`[MarketplaceSearch] failed after ${Date.now() - startedAt}ms:`, err instanceof Error ? err.message : err);
        throw err;
      });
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
  discoverAccounts: (q?: string) => request<unknown>(`/api/accounts${q ? `?q=${encodeURIComponent(q)}` : ''}`).then(accountList),

  getAccount: (handle: string) =>
    request<{ account?: AccountSummary; videos?: unknown } | undefined>(`/api/accounts/${encodeURIComponent(handle)}`).then((r): { account: AccountSummary; videos: Video[] } => {
      if (!r || !r.account) throw new ApiError('This account is not available.');
      return { account: r.account, videos: normalizeVideos(r.videos) };
    }),

  followAccount: (handle: string) =>
    request<{ following: boolean; followersCount: number }>(`/api/accounts/${encodeURIComponent(handle)}/follow`, { method: 'POST' }).then((r) => (r.following && trackAction('follow'), r)),

  getNotifications: (cursor?: string | null) => request<unknown>(withCursor('/api/notifications', cursor)).then(normalizeNotifications),

  markNotificationsRead: () => request<{ ok: boolean }>('/api/notifications/read-all', { method: 'POST' }),

  // Real accounts — see backend/src/routes/account.ts. Both calls
  // return the CANONICAL sessionId for the account; callers must pass
  // it to setSessionId() (exported above) to actually adopt it, which
  // is what makes the account's existing videos/handle show up.
  signup: (email: string, password: string) =>
    request<{ sessionId: string; email: string; handle: string | null; displayName: string | null; avatar: string | null; bio: string | null }>(
      '/api/account/signup',
      json('POST', { email, password })
    ).then((r) => (trackAction('signup'), r)),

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
