import { API_BASE } from '../lib/config';
import { getAdminToken, setAdminToken } from '../lib/api';
import { ChunkError, uploadInChunks } from '../lib/chunkUpload';
import type { ChunkIO } from '../lib/chunkUpload';

// ---------- types ----------
export type Role = 'PRIMARY' | 'SECONDARY';

export interface Admin {
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Effective permissions ("videos.delete"); the primary admin has all of them. */
  permissions: string[];
}

export interface AdminRecord extends Admin {
  disabled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  createdBy: string | null;
}

export interface PageMeta {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export interface LocationOption {
  id: string;
  name: string;
}

export interface LocationRecord extends LocationOption {
  country: string;
  city: string;
  videoCount: number;
  userCount: number;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  email: string;
  createdAt: string;
  suspendedAt: string | null;
  status: 'active' | 'suspended';
  handle: string | null;
  displayName: string | null;
  bio: string | null;
  avatar: string | null;
  locationId: string | null;
  location: LocationOption | null;
  videoCount?: number;
}

export interface UserDetail extends UserRecord {
  commentCount: number;
  followers: number;
  following: number;
  recentVideos: Array<{ id: string; title: string; poster: string | null; views: number; likes: number; createdAt: string }>;
}

export interface VideoRecord {
  id: string;
  title: string;
  description: string;
  url: string;
  poster: string | null;
  duration: number | null;
  size: number;
  likes: number;
  views: number;
  comments: number;
  shares: number;
  hashtags: string[];
  createdAt: string;
  locationId: string | null;
  location: LocationOption | null;
  uploader: { handle: string | null; displayName: string | null; userId: string | null } | null;
  reportCount: number;
  hidden: boolean;
  hiddenAt: string | null;
  /** 0-based position in the pinned list (top of the feed); null = not pinned. */
  pinRank: number | null;
}

export interface CommentRecord {
  id: string;
  text: string;
  author: string;
  likes: number;
  isReply: boolean;
  createdAt: string;
  video: { id: string; title: string } | null;
}

export interface ReportGroup {
  videoId: string;
  title: string;
  url: string;
  poster: string | null;
  reportCount: number;
  reasons: string[];
  lastReportedAt: string | null;
}

export interface ProductRecord {
  id: string;
  name: string;
  price: string;
  category: string;
  image: string;
}

export interface AuditEntry {
  id: string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: string | null;
  detail: string | null;
  createdAt: string;
}

export interface ResourceDef {
  key: string;
  label: string;
  actions: Array<'view' | 'create' | 'edit' | 'delete' | 'manage'>;
}

export interface DashboardStats {
  users?: { total: number; suspended: number; newThisWeek: number };
  videos?: {
    total: number;
    newThisWeek: number;
    totalViews: number;
    totalLikes: number;
    totalShares: number;
    recent: Array<{ id: string; title: string; views: number; likes: number; createdAt: string }>;
  };
  comments?: { total: number };
  reports?: { openVideos: number };
  products?: { total: number };
  locations?: { total: number };
  admins?: { total: number };
}

export interface SiteRecord {
  id: string;
  name: string;
  slug: string;
  baseUrl: string;
  apiBase: string;
  apiType: string;
  country: string;
  currency: string;
  /** Deprecated cash commission (kept in the database for rollback; no longer used). */
  commissionPct: number;
  /** Order value (in the shop's currency) that earns one point; 0 = use the global default (Points → Settings). */
  unitsPerPoint: number;
  active: boolean;
  /** Sites allowed to embed videos carrying this shop's products, one origin per line; empty = anywhere. */
  embedOrigins: string;
  createdAt: string;
  secretHint: string;
  clicks?: number;
  conversions?: number;
}

export interface SpecIssue {
  level: 'error' | 'warning';
  message: string;
}
export interface SiteTestResult {
  ok: boolean;
  status?: number;
  ms: number;
  issues: SpecIssue[];
  sampleCount?: number;
}

export interface PartnerApplicationRecord {
  id: string;
  name: string;
  baseUrl: string;
  apiBase: string;
  country: string;
  currency: string;
  contactName: string;
  contactEmail: string;
  notes: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewNote: string;
  siteId: string | null;
  /** The listing-API check made when the shop applied. */
  verification: { ok: boolean; ms: number; sampleCount: number; issues: SpecIssue[] } | null;
  createdAt: string;
  reviewedAt: string | null;
}

/** Mirrors backend/src/lib/core/settings.ts. */
export interface SiteSettings {
  guestPrompt: { enabled: boolean; firstAfterSeconds: number; baseGapSeconds: number; backoff: number; maxPerSession: number; autoHideSeconds: number };
  maintenance: { enabled: boolean; message: string };
  announcement: { enabled: boolean; text: string; link: string; level: 'info' | 'success' | 'warning'; version: string };
  features: { signups: boolean; uploads: boolean; comments: boolean; partnerApplications: boolean };
  rewards: { enabled: boolean; unitsPerPoint: number; minPointsPerSale: number; maxPointsPerSale: number; holdDays: number; redeemThreshold: number };
  promotions: { enabled: boolean; payWindowHours: number; allowPoints: boolean; mtn: boolean; airtel: boolean; maxOpenPerUser: number };
  app: { minVersion: string; latestVersion: string; updateUrl: string; updateMessage: string };
  appPopup: {
    enabled: boolean;
    firstAfterSeconds: number;
    repeatEveryHours: number;
    maxTimes: number;
    quietDaysAfterDownload: number;
    audience: 'android' | 'mobile' | 'all';
    title: string;
    message: string;
    buttonLabel: string;
    version: string;
    /** Write-only: set true when saving to show the pop-up again to everyone who closed it. */
    showAgain?: boolean;
  };
  analytics: { enabled: boolean; retentionDays: number; respectDoNotTrack: boolean };
}

export interface AppReleaseRecord {
  id: string;
  version: string;
  notes: string;
  fileName: string;
  size: number;
  sha256: string;
  published: boolean;
  isLatest: boolean;
  mandatory: boolean;
  downloads: number;
  uploadedBy: string;
  createdAt: string;
  downloadUrl: string;
}

export interface TrafficReport {
  days: number;
  totals: { visitors: number; newVisitors: number; returningVisitors: number; visits: number; pageviews: number; pagesPerVisit: number; avgVisitSeconds: number; bounceRate: number; previous: { visitors: number; visits: number; pageviews: number } };
  live: { last5Minutes: number; last24Hours: number };
  series: Array<{ day: string; visitors: number; pageviews: number }>;
  pages: Array<{ path: string; views: number; visitors: number; avgSeconds: number }>;
  referrers: Array<{ name: string; visits: number }>;
  devices: Array<{ name: string; visitors: number }>;
  systems: Array<{ name: string; visitors: number }>;
  browsers: Array<{ name: string; visitors: number }>;
  countries: Array<{ name: string; visitors: number }>;
  actions: Array<{ type: string; events: number; visitors: number }>;
  topVideos: Array<{ id: string; title: string; views: number; visitors: number }>;
  funnel: { visitors: number; watched: number; engaged: number; signedUp: number; uploaded: number };
}

export interface SiteImpact {
  name: string;
  pins: number;
  clicks: number;
  conversions: number;
  saved: number;
  applications: number;
  payments: number;
  payouts: number;
}
export interface SettingsRecord {
  settings: SiteSettings;
  updatedAt: string | null;
  updatedBy: string;
}

export interface SeriesBlock {
  series: Array<{ day: string; value: number }>;
  total: number;
  /** The same count over the equally long period before this one. */
  previous: number;
}
export interface AnalyticsData {
  days: number;
  signups?: SeriesBlock;
  uploads?: SeriesBlock;
  comments?: SeriesBlock;
  clicks?: SeriesBlock;
  conversions?: SeriesBlock;
  topVideos?: Array<{ id: string; title: string; views: number; likes: number; shares: number }>;
  topShops?: Array<{ siteId: string; name: string; clicks: number }>;
  funnel?: { impressions: number; saves: number; clicks: number; conversions: number };
  partners?: { pendingApplications: number; activeShops: number; totalShops: number };
}

export interface SystemInfo {
  db: { ok: boolean; ms: number; error?: string };
  migrations: { applied: number; failed: number; latest: string | null; expected: number } | null;
  runtime: { node: string; uptimeSeconds: number; rssMb: number; env: string; version: string };
  config: Record<string, boolean>;
}

export interface AttributionOverview {
  days: number;
  totals: { saves: number; clicks: number; conversions: number; revenue: Record<string, number>; credited: Record<string, number>; pointsCredited: number | null };
  sites: Array<{ site: string; saves: number; clicks: number; conversions: number; revenue: Record<string, number> }>;
  topVideos: Array<{ videoId: string; title: string; clicks: number; conversions: number }>;
  topCreators: Array<{ handle: string; clicks: number; conversions: number; earned: Record<string, number> }>;
}

export interface CohortSummary {
  sessions: number;
  watchThrough: number;
  sd: number;
  completionRate: number;
  avgWatchSec: number;
}
export type GuardrailVerdict = 'insufficient_data' | 'no_harm' | 'harm' | 'benefit';
export interface GuardrailReport {
  days: number;
  holdoutPct: number;
  cohorts: { exposed: CohortSummary; holdout: CohortSummary; untagged: CohortSummary };
  comparison: { verdict: GuardrailVerdict; deltaWatchThrough: number; ci95: [number | null, number | null]; deltaCompletion: number; pValue: number | null; minSessions: number };
  funnel: Array<{ site: string; impressions: number; saves: number; clicks: number; sales: number; saveRate: number | null; clickRate: number | null; saleRate: number | null }>;
}

export type PayoutStatus = 'pending' | 'approved' | 'paid' | 'reversed';
export interface PayoutRecord {
  id: string;
  creator: string;
  amount: number;
  currency: string;
  status: PayoutStatus;
  createdAt: string;
  site: string;
  orderId: string;
  orderAmount: number;
  videoTitle: string | null;
}

export interface ProductPin {
  id?: string;
  url: string;
  title: string;
  startMs: number;
  endMs: number | null;
  x?: number | null;
  y?: number | null;
  site?: string;
}

// ---------- transport ----------
export const UNAUTHORIZED_EVENT = 'piitrade-admin-unauthorized';

type Query = Record<string, string | number | boolean | null | undefined>;

function qs(query?: Query): string {
  if (!query) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '' && v !== false) p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function req<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  const token = getAdminToken();
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  const res = await fetch(`${API_BASE}${path}${qs(query)}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined && !isForm ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: res.statusText }));
    // Only treat 401 as "signed out" when we actually sent a token — a wrong
    // password on the login form is also a 401 and must not look like expiry.
    if (res.status === 401 && token) {
      setAdminToken(null);
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    }
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

/** Resumable upload for admins (APK files): talks to /api/admin/app-releases/uploads with the admin token. */
const adminChunkIO: ChunkIO = {
  start: (fileName, size, kind) => req('POST', '/api/admin/app-releases/uploads', { fileName, size, kind }),
  status: async (uploadId) => {
    try {
      return await req<{ received: number[]; chunkSize: number; totalChunks: number; size: number }>('GET', `/api/admin/app-releases/uploads/${uploadId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'failed';
      throw new ChunkError(msg, !/no longer available|not found/i.test(msg) && /network|fetch|failed to/i.test(msg), /no longer available|not found/i.test(msg) ? 'UPLOAD_NOT_FOUND' : undefined);
    }
  },
  put: (uploadId, index, piece, onBytes) =>
    new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', `${API_BASE}/api/admin/app-releases/uploads/${uploadId}/chunks/${index}`);
      const token = getAdminToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      let stall: ReturnType<typeof setTimeout> | null = null;
      const arm = () => {
        if (stall) clearTimeout(stall);
        stall = setTimeout(() => xhr.abort(), 45_000);
      };
      const disarm = () => {
        if (stall) clearTimeout(stall);
      };
      arm();
      xhr.upload.onprogress = (e) => {
        arm();
        if (e.lengthComputable) onBytes(e.loaded);
      };
      xhr.onload = () => {
        disarm();
        if (xhr.status >= 200 && xhr.status < 300) return resolve();
        let body: any = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* not JSON */
        }
        reject(new ChunkError(body?.error || `Upload failed (${xhr.status})`, xhr.status === 408 || xhr.status === 429 || xhr.status >= 500 || body?.code === 'CHUNK_INTERRUPTED', body?.code));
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
    }),
};

const get = <T,>(path: string, query?: Query) => req<T>('GET', path, undefined, query);
const post = <T,>(path: string, body?: unknown) => req<T>('POST', path, body ?? {});
const patch = <T,>(path: string, body: unknown) => req<T>('PATCH', path, body);
const put = <T,>(path: string, body: unknown) => req<T>('PUT', path, body);
const del = <T = void,>(path: string, query?: Query) => req<T>('DELETE', path, undefined, query);

type List = { q?: string; page?: number; limit?: number };

// ---------- API ----------
// ---------- points, promotions, mobile-money payments ----------
export type PromotionStatus = 'pending_review' | 'approved' | 'rejected' | 'active' | 'suspended' | 'completed' | 'cancelled' | 'lapsed';
export type PaymentStatus = 'initiated' | 'pending' | 'successful' | 'failed' | 'expired' | 'cancelled';

export interface PromotionPackage {
  id: string;
  name: string;
  description: string;
  durationDays: number;
  feeUgx: number;
  pointsCost: number;
  active: boolean;
  sortOrder: number;
  applications?: number;
}

export interface PromotionApplicationRecord {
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
  updatedAt: string;
  applicant?: { handle: string | null; displayName?: string | null };
}

export interface PromotionEventRecord {
  id: string;
  type: string;
  label: string;
  actor: string;
  detail: string;
  internal: boolean;
  createdAt: string;
}

export interface PaymentRecord {
  id: string;
  ref: string;
  applicationId: string;
  provider: string;
  /** Full number only for admins who can manage payments; masked otherwise. */
  phone: string;
  amountUgx: number;
  currency: string;
  status: PaymentStatus;
  providerRef: string | null;
  failureReason: string;
  manual: boolean;
  followUp: string;
  followUpResolvedAt: string | null;
  expiresAt: string;
  lastCheckedAt: string | null;
  settledAt: string | null;
  createdAt: string;
  application?: { id: string; ref: string; title: string; status: PromotionStatus } | null;
  payer?: { handle: string | null };
}

export interface PaymentSummary {
  collected: { today: { amountUgx: number; count: number }; last7Days: { amountUgx: number; count: number }; last30Days: { amountUgx: number; count: number } };
  successRate30d: number | null;
  byProvider: Array<{ provider: string; amountUgx: number; count: number }>;
  byStatus30d: Record<string, number>;
  waiting: number;
  needsFollowUp: number;
}

export interface PointsSummary { outstanding: number; pending: number; issued: number; spent: number; earnedLast30Days: number; holders: number }
export interface PointHolder { sessionId: string; handle: string | null; available: number; pending: number }
export interface PointLedgerEntry {
  id: string;
  kind: 'earn' | 'spend' | 'refund' | 'reversal' | 'adjust';
  points: number;
  status: 'pending' | 'available' | 'posted' | 'void';
  availableAt: string | null;
  note: string;
  applicationId: string | null;
  createdAt: string;
  creator: string | null;
  adminEmail: string | null;
}

export interface PaymentSetup {
  mtn: { configured: boolean };
  airtel: { configured: boolean };
  mock: boolean;
  offered: string[];
  publicApiUrl: string | null;
  airtelCallbackUrl: string | null;
}

export const adminApi = {
  // auth
  setupStatus: () => get<{ needsSetup: boolean; requiresSetupCode: boolean }>('/api/auth/setup-status'),
  register: (data: { email: string; password: string; name?: string; setupCode?: string }) =>
    post<{ token: string; admin: Admin }>('/api/auth/register', data),
  login: (email: string, password: string) => post<{ token: string; admin: Admin }>('/api/auth/login', { email, password }),
  me: () => get<{ admin: Admin }>('/api/auth/me'),
  updateMe: (name: string) => patch<{ admin: Admin }>('/api/auth/me', { name }),
  changePassword: (currentPassword: string, newPassword: string) => post<void>('/api/auth/password', { currentPassword, newPassword }),

  // dashboard
  stats: () => get<DashboardStats>('/api/admin/stats'),
  analytics: (days: number) => get<AnalyticsData>('/api/admin/analytics', { days }),

  // ---- promotions
  listPromotions: (q: { status?: string; q?: string; page?: number; limit?: number }) =>
    get<{ applications: PromotionApplicationRecord[]; counts: Record<string, number>; page: number; limit: number; total: number; pages: number }>('/api/admin/promotions', q),
  getPromotion: (id: string) => get<{ application: PromotionApplicationRecord; events: PromotionEventRecord[]; payments: PaymentRecord[] }>(`/api/admin/promotions/${id}`),
  approvePromotion: (id: string, body: { feeUgx?: number; pointsCost?: number; note?: string }) => post(`/api/admin/promotions/${id}/approve`, body),
  rejectPromotion: (id: string, reason: string) => post(`/api/admin/promotions/${id}/reject`, { reason }),
  suspendPromotion: (id: string, reason: string) => post(`/api/admin/promotions/${id}/suspend`, { reason }),
  resumePromotion: (id: string) => post(`/api/admin/promotions/${id}/resume`),
  extendPromotion: (id: string, days: number, note?: string) => post(`/api/admin/promotions/${id}/extend`, { days, note }),
  cancelPromotion: (id: string, body: { note: string; refund: boolean }) => post(`/api/admin/promotions/${id}/cancel`, body),
  notePromotion: (id: string, text: string, visibleToApplicant: boolean) => post(`/api/admin/promotions/${id}/note`, { text, visibleToApplicant }),
  listPromotionPackages: () => get<{ packages: PromotionPackage[] }>('/api/admin/promotions/packages'),
  createPromotionPackage: (body: Partial<PromotionPackage>) => post<{ package: PromotionPackage }>('/api/admin/promotions/packages', body),
  updatePromotionPackage: (id: string, body: Partial<PromotionPackage>) => patch<{ package: PromotionPackage }>(`/api/admin/promotions/packages/${id}`, body),
  deletePromotionPackage: (id: string) => del(`/api/admin/promotions/packages/${id}`),

  // ---- mobile-money payments
  paymentSummary: () => get<PaymentSummary>('/api/admin/payments/summary'),
  paymentSetup: () => get<PaymentSetup>('/api/admin/payments/setup'),
  listPayments: (q: { status?: string; provider?: string; q?: string; from?: string; to?: string; followUp?: boolean; page?: number; limit?: number }) =>
    get<{ payments: PaymentRecord[]; page: number; limit: number; total: number; pages: number }>('/api/admin/payments', { ...q, followUp: q.followUp ? '1' : undefined }),
  getPayment: (id: string) => get<{ payment: PaymentRecord; events: Array<{ id: string; type: string; actor: string; detail: string; createdAt: string }> }>(`/api/admin/payments/${id}`),
  recheckPayment: (id: string) => post<{ status: PaymentStatus }>(`/api/admin/payments/${id}/recheck`),
  markPaymentReceived: (id: string, body: { providerRef?: string; note: string }) => post(`/api/admin/payments/${id}/mark-received`, body),
  cancelPayment: (id: string, note?: string) => post(`/api/admin/payments/${id}/cancel`, { note }),
  resolvePaymentFollowUp: (id: string, note?: string) => post(`/api/admin/payments/${id}/resolve`, { note }),
  /** CSV needs the auth header, so it is fetched and handed to the browser as a file instead of being a plain link. */
  exportPayments: async (q: { status?: string; provider?: string; q?: string; from?: string; to?: string; followUp?: boolean }) => {
    const token = getAdminToken();
    const res = await fetch(`${API_BASE}/api/admin/payments/export.csv${qs({ ...q, followUp: q.followUp ? '1' : undefined })}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error((await res.json().catch(() => ({ error: res.statusText }))).error || `Export failed (${res.status})`);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = `piitrade-payments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  },

  // ---- points
  pointsSummary: () => get<PointsSummary>('/api/admin/points/summary'),
  pointHolders: (q?: string) => get<{ holders: PointHolder[] }>('/api/admin/points/holders', { q }),
  pointLedger: (q: { kind?: string; status?: string; q?: string; page?: number; limit?: number }) =>
    get<{ entries: PointLedgerEntry[]; page: number; limit: number; total: number; pages: number }>('/api/admin/points/ledger', q),
  adjustPoints: (body: { handle: string; points: number; note: string }) => post('/api/admin/points/adjust', body),
  releasePoints: (entryId: string) => post(`/api/admin/points/entries/${entryId}/release`),
  reversePoints: (entryId: string, note: string) => post(`/api/admin/points/entries/${entryId}/reverse`, { note }),
  getSettings: () => get<SettingsRecord>('/api/admin/settings'),
  saveSettings: (patch: Partial<{ [K in keyof SiteSettings]: Partial<SiteSettings[K]> }>) => put<SettingsRecord & { changed: string[] }>('/api/admin/settings', patch),
  systemInfo: () => get<SystemInfo>('/api/admin/system'),
  clearCaches: () => post<{ ok: boolean }>('/api/admin/system/clear-caches'),
  permissionCatalog: () => get<{ resources: ResourceDef[] }>('/api/admin/permissions'),

  // users
  listUsers: (q: List & { status?: string; locationId?: string }) => get<{ users: UserRecord[] } & PageMeta>('/api/admin/users', q),
  getUser: (id: string) => get<{ user: UserDetail }>(`/api/admin/users/${id}`),
  createUser: (data: Record<string, unknown>) => post<{ user: UserRecord }>('/api/admin/users', data),
  updateUser: (id: string, data: Record<string, unknown>) => patch<{ user: UserRecord }>(`/api/admin/users/${id}`, data),
  suspendUser: (id: string, reason?: string) => post<void>(`/api/admin/users/${id}/suspend`, { reason }),
  unsuspendUser: (id: string) => post<void>(`/api/admin/users/${id}/unsuspend`),
  deleteUser: (id: string, deleteContent: boolean) => del(`/api/admin/users/${id}`, { deleteContent }),

  // videos
  listVideos: (q: List & { sort?: string; locationId?: string; reported?: boolean; uploader?: string; status?: string }) =>
    get<{ videos: VideoRecord[] } & PageMeta>('/api/admin/videos', q),
  getVideo: (id: string) => get<{ video: VideoRecord; reports: Array<{ reason: string; createdAt: string }> }>(`/api/admin/videos/${id}`),
  updateVideo: (id: string, data: { title?: string; description?: string; locationId?: string | null }) =>
    patch<{ video: VideoRecord }>(`/api/admin/videos/${id}`, data),
  deleteVideo: (id: string) => del(`/api/admin/videos/${id}`),
  hideVideo: (id: string) => post<{ video: VideoRecord }>(`/api/admin/videos/${id}/hide`, {}),
  unhideVideo: (id: string) => post<{ video: VideoRecord }>(`/api/admin/videos/${id}/unhide`, {}),
  pinVideo: (id: string, pinned: boolean, position?: number) => put<{ pinned: boolean; ids: string[] }>(`/api/admin/videos/${id}/pin`, { pinned, position }),
  reorderPins: (ids: string[]) => put<{ ids: string[] }>('/api/admin/videos/pins/order', { ids }),
  videoComments: (id: string) => get<{ comments: Array<{ id: string; author: string; text: string; createdAt: string }> }>(`/api/admin/videos/${id}/comments`),

  // comments
  listComments: (q: List & { videoId?: string }) => get<{ comments: CommentRecord[] } & PageMeta>('/api/admin/comments', q),
  updateComment: (id: string, text: string) => patch<void>(`/api/admin/comments/${id}`, { text }),
  deleteComment: (id: string) => del(`/api/admin/comments/${id}`),

  // reports
  listReports: () => get<{ reports: ReportGroup[] }>('/api/admin/reports'),
  dismissReports: (videoId: string) => del(`/api/admin/reports/${videoId}`),

  // products
  listProducts: (q?: string) => get<{ products: ProductRecord[] }>('/api/admin/products', { q }),
  createProduct: (d: { name: string; price: string; category: string; image: File }) => {
    const f = new FormData();
    f.append('name', d.name);
    f.append('price', d.price);
    f.append('category', d.category);
    f.append('image', d.image);
    return req<{ product: ProductRecord }>('POST', '/api/admin/products', f);
  },
  updateProduct: (id: string, d: { name?: string; price?: string; category?: string; image?: File | null }) => {
    const f = new FormData();
    if (d.name !== undefined) f.append('name', d.name);
    if (d.price !== undefined) f.append('price', d.price);
    if (d.category !== undefined) f.append('category', d.category);
    if (d.image) f.append('image', d.image);
    return req<{ product: ProductRecord }>('PATCH', `/api/admin/products/${id}`, f);
  },
  deleteProduct: (id: string) => del(`/api/admin/products/${id}`),

  // locations
  locationOptions: () => get<{ locations: LocationOption[] }>('/api/admin/locations/options'),
  listLocations: (q?: string) => get<{ locations: LocationRecord[] }>('/api/admin/locations', { q }),
  createLocation: (d: { name: string; country?: string; city?: string }) => post<{ location: LocationRecord }>('/api/admin/locations', d),
  updateLocation: (id: string, d: { name?: string; country?: string; city?: string }) => patch<{ location: LocationRecord }>(`/api/admin/locations/${id}`, d),
  deleteLocation: (id: string) => del(`/api/admin/locations/${id}`),

  // admins (primary only)
  listAdmins: () => get<{ admins: AdminRecord[] }>('/api/admin/admins'),
  createAdmin: (d: { email: string; name?: string; password: string; permissions: string[] }) => post<{ admin: AdminRecord }>('/api/admin/admins', d),
  updateAdmin: (id: string, d: { email?: string; name?: string; password?: string; permissions?: string[]; disabled?: boolean }) =>
    patch<{ admin: AdminRecord }>(`/api/admin/admins/${id}`, d),
  deleteAdmin: (id: string) => del(`/api/admin/admins/${id}`),

  // shops, attribution, payouts
  listSites: () => get<{ sites: SiteRecord[] }>('/api/admin/sites'),
  createSite: (d: Record<string, unknown>) => post<{ site: SiteRecord; postbackSecret: string }>('/api/admin/sites', d),
  updateSite: (id: string, d: Record<string, unknown>) => patch<{ site: SiteRecord }>(`/api/admin/sites/${id}`, d),
  revealSiteSecret: (id: string) => get<{ postbackSecret: string }>(`/api/admin/sites/${id}/secret`),
  rotateSiteSecret: (id: string) => post<{ postbackSecret: string }>(`/api/admin/sites/${id}/rotate-secret`),
  testSite: (id: string) => post<SiteTestResult>(`/api/admin/sites/${id}/test`),
  deleteSite: (id: string) => del(`/api/admin/sites/${id}`),
  siteImpact: (id: string) => get<SiteImpact>(`/api/admin/sites/${id}/impact`),

  // mobile app releases (APK)
  listAppReleases: () => get<{ releases: AppReleaseRecord[]; maxMb: number }>('/api/admin/app-releases'),
  createAppRelease: (body: { uploadId: string; version: string; notes?: string; mandatory?: boolean; publish?: boolean; makeLatest?: boolean }) =>
    post<{ release: AppReleaseRecord }>('/api/admin/app-releases', body),
  updateAppRelease: (id: string, body: Partial<{ notes: string; mandatory: boolean; published: boolean; isLatest: boolean }>) =>
    patch<{ release: AppReleaseRecord }>(`/api/admin/app-releases/${id}`, body),
  deleteAppRelease: (id: string) => del(`/api/admin/app-releases/${id}`),
  /** Resumable APK upload: same pieces-and-resume method as video uploads. Resolves with the upload id to finish with. */
  uploadApk: (file: File, onProgress: (pct: number) => void) =>
    uploadInChunks(file, adminChunkIO, { kind: 'apk', onBytes: (sent, total) => onProgress(Math.min(100, Math.floor((sent / total) * 100))) }),

  // visitors & behaviour
  getTraffic: (days: number) => get<TrafficReport>('/api/admin/traffic', { days }),
  listPartnerApplications: (status?: string) => get<{ applications: PartnerApplicationRecord[] }>('/api/admin/partner-applications', { status }),
  recheckPartnerApplication: (id: string) => post<SiteTestResult>(`/api/admin/partner-applications/${id}/recheck`),
  approvePartnerApplication: (id: string, unitsPerPoint: number, reviewNote?: string) =>
    post<{ siteId: string }>(`/api/admin/partner-applications/${id}/approve`, { unitsPerPoint, reviewNote }),
  rejectPartnerApplication: (id: string, reviewNote?: string) => post<{ ok: boolean }>(`/api/admin/partner-applications/${id}/reject`, { reviewNote }),
  attributionOverview: (q: { days?: number; siteId?: string }) => get<AttributionOverview>('/api/admin/attribution/overview', q),
  guardrail: (days: number) => get<GuardrailReport>('/api/admin/attribution/guardrail', { days }),
  listPayouts: (q: { status?: string; page?: number; limit?: number }) => get<{ entries: PayoutRecord[] } & PageMeta>('/api/admin/attribution/payouts', q),
  setPayoutStatus: (id: string, status: PayoutStatus) => patch<{ ok: boolean }>(`/api/admin/attribution/payouts/${id}`, { status }),
  getVideoProducts: (id: string) => get<{ products: ProductPin[] }>(`/api/admin/videos/${id}/products`),
  setVideoProducts: (id: string, products: ProductPin[]) => req<{ count: number }>('PUT', `/api/admin/videos/${id}/products`, { products }),

  // audit (primary only)
  listAudit: (q: List) => get<{ entries: AuditEntry[] } & PageMeta>('/api/admin/audit', q),
};
