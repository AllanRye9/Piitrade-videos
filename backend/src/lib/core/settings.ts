import { prisma } from '../../db';
import { HttpError } from './httpError';

/**
 * Site & app settings, edited by admins (Admin → Site & app settings) and read by the web app, the mobile app
 * and the API itself. Stored as ONE JSON document (AppSetting key "site"); anything missing falls back to
 * DEFAULT_SETTINGS, so adding a setting later never needs a migration.
 */
export interface SiteSettings {
  /**
   * Everyone can watch without an account. After they have really been watching for a while a closable
   * "sign in" card appears, then again less and less often (each gap × backoff).
   */
  guestPrompt: {
    enabled: boolean;
    /** Seconds of actual watch time before the first prompt. */
    firstAfterSeconds: number;
    /** Watch-time gap before the 2nd prompt; later gaps are multiplied by `backoff`. */
    baseGapSeconds: number;
    backoff: number;
    /** Most prompts shown in one visit / app session. */
    maxPerSession: number;
    /** The card closes itself after this long if ignored. */
    autoHideSeconds: number;
  };
  /** While on, every write (POST/PUT/PATCH/DELETE) from the public app is refused with 503; watching still works. */
  maintenance: { enabled: boolean; message: string };
  /** A banner shown on web and app. `version` changes whenever the content does, so dismissed banners reappear. */
  announcement: { enabled: boolean; text: string; link: string; level: 'info' | 'success' | 'warning'; version: string };
  /** Switches for parts of the product. */
  features: { signups: boolean; uploads: boolean; comments: boolean; partnerApplications: boolean };
  /**
   * Points programme. Creators earn points when a shop reports a sale that started on their video; points can pay for a
   * product promotion once the balance reaches `redeemThreshold`.
   */
  rewards: {
    enabled: boolean;
    /** Order value (in the shop's own currency) that earns one point. A shop can override it (Admin → Shops). */
    unitsPerPoint: number;
    /** Every credited sale earns at least this many points ("starts from 1 point"). */
    minPointsPerSale: number;
    /** Most points one sale can earn; 0 = no cap. */
    maxPointsPerSale: number;
    /** Days earned points stay pending (so refunds can still cancel them) before they can be used. */
    holdDays: number;
    /** Balance a creator must have before points can be used to apply for a promotion. */
    redeemThreshold: number;
  };
  /** Daily check-in: points for opening the app and tapping Check in once a day, plus a bonus for an unbroken streak. */
  checkIn: {
    enabled: boolean;
    /** Points for each day. */
    dailyPoints: number;
    /** Every this-many consecutive days earns the bonus; 0 = no streak bonus. */
    streakDays: number;
    streakBonus: number;
  };
  /** Product promotion, bought with points only (applications, admin approval, points price). */
  promotions: {
    enabled: boolean;
    /** How long an approved application waits to be paid with points before it lapses. */
    payWindowHours: number;
    /** Applications one person can have waiting for review or payment at once. */
    maxOpenPerUser: number;
  };
  /** Mobile app version policy: below `minVersion` the app asks for an update and cannot be used. */
  app: { minVersion: string; latestVersion: string; updateUrl: string; updateMessage: string };
  /**
   * The "get the app" pop-up on the website's home page. It only appears while an APK is published
   * (Admin → Mobile app), never inside the app itself, and follows the timing below.
   */
  appPopup: {
    enabled: boolean;
    /** Seconds on the home page before the first pop-up. */
    firstAfterSeconds: number;
    /** Hours before it comes back after someone closes it. */
    repeatEveryHours: number;
    /** Most times one person is shown it, in total; 0 = no limit. */
    maxTimes: number;
    /** After someone taps Download, leave them alone for this many days. */
    quietDaysAfterDownload: number;
    /** Who sees it: Android phones only, any phone or tablet, or everyone. */
    audience: 'android' | 'mobile' | 'all';
    title: string;
    message: string;
    buttonLabel: string;
    /** Changes when the text changes or an admin chooses "show again to everyone", so earlier dismissals no longer count. */
    version: string;
  };
  /** Visitor and behaviour tracking (Admin → Visitors). No IP address is stored. */
  analytics: { enabled: boolean; retentionDays: number; respectDoNotTrack: boolean };
}

export const DEFAULT_SETTINGS: SiteSettings = {
  guestPrompt: { enabled: true, firstAfterSeconds: 20, baseGapSeconds: 60, backoff: 1.6, maxPerSession: 5, autoHideSeconds: 12 },
  maintenance: { enabled: false, message: 'We are making improvements and will be back shortly. You can keep watching, but uploads, likes and comments are paused.' },
  announcement: { enabled: false, text: '', link: '', level: 'info', version: '0' },
  features: { signups: true, uploads: true, comments: true, partnerApplications: true },
  rewards: { enabled: true, unitsPerPoint: 10_000, minPointsPerSale: 1, maxPointsPerSale: 0, holdDays: 7, redeemThreshold: 100 },
  checkIn: { enabled: true, dailyPoints: 1, streakDays: 7, streakBonus: 5 },
  promotions: { enabled: true, payWindowHours: 72, maxOpenPerUser: 5 },
  app: { minVersion: '', latestVersion: '', updateUrl: '', updateMessage: 'A new version of Piitrade Videos is required to continue.' },
  appPopup: {
    enabled: true,
    firstAfterSeconds: 20,
    repeatEveryHours: 24,
    maxTimes: 5,
    quietDaysAfterDownload: 30,
    audience: 'android',
    title: 'Get the Piitrade Videos app',
    message: 'Watch faster, upload in the background and get notified about new videos. Free for Android.',
    buttonLabel: 'Download the app',
    version: '0',
  },
  analytics: { enabled: true, retentionDays: 180, respectDoNotTrack: true },
};

const bad = (field: string, why: string) => new HttpError(400, `${field}: ${why}`, { code: 'INVALID_SETTING' });

function num(v: unknown, field: string, min: number, max: number): number {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max) throw bad(field, `must be a number between ${min} and ${max}`);
  return n;
}
function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw bad(field, 'must be true or false');
  return v;
}
function text(v: unknown, field: string, max: number): string {
  if (typeof v !== 'string') throw bad(field, 'must be text');
  const t = v.trim();
  if (t.length > max) throw bad(field, `must be at most ${max} characters`);
  return t;
}
function url(v: unknown, field: string): string {
  const t = text(v, field, 500);
  if (t && !/^https?:\/\/[^\s]+$/i.test(t) && !/^\/[^\s]*$/.test(t)) throw bad(field, 'must be an http(s) URL or a path starting with /');
  return t;
}
function version(v: unknown, field: string): string {
  const t = text(v, field, 20);
  if (t && !/^\d+(\.\d+){0,3}$/.test(t)) throw bad(field, 'must look like 1.2.3');
  return t;
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Applies a (partial) patch on top of `base` and returns the full, validated settings. Unknown keys are ignored;
 * a known key with a bad value throws a 400 naming it, so a typo never silently half-saves.
 */
export function applySettingsPatch(base: SiteSettings, patch: unknown): SiteSettings {
  if (!isObj(patch)) throw bad('settings', 'must be an object');
  const out: SiteSettings = JSON.parse(JSON.stringify(base));
  const g = patch.guestPrompt;
  if (g !== undefined) {
    if (!isObj(g)) throw bad('guestPrompt', 'must be an object');
    if ('enabled' in g) out.guestPrompt.enabled = bool(g.enabled, 'guestPrompt.enabled');
    if ('firstAfterSeconds' in g) out.guestPrompt.firstAfterSeconds = num(g.firstAfterSeconds, 'guestPrompt.firstAfterSeconds', 3, 3600);
    if ('baseGapSeconds' in g) out.guestPrompt.baseGapSeconds = num(g.baseGapSeconds, 'guestPrompt.baseGapSeconds', 10, 7200);
    if ('backoff' in g) out.guestPrompt.backoff = num(g.backoff, 'guestPrompt.backoff', 1, 5);
    if ('maxPerSession' in g) out.guestPrompt.maxPerSession = Math.round(num(g.maxPerSession, 'guestPrompt.maxPerSession', 0, 50));
    if ('autoHideSeconds' in g) out.guestPrompt.autoHideSeconds = num(g.autoHideSeconds, 'guestPrompt.autoHideSeconds', 3, 120);
  }
  const m = patch.maintenance;
  if (m !== undefined) {
    if (!isObj(m)) throw bad('maintenance', 'must be an object');
    if ('enabled' in m) out.maintenance.enabled = bool(m.enabled, 'maintenance.enabled');
    if ('message' in m) out.maintenance.message = text(m.message, 'maintenance.message', 300);
  }
  const a = patch.announcement;
  if (a !== undefined) {
    if (!isObj(a)) throw bad('announcement', 'must be an object');
    const before = JSON.stringify([base.announcement.enabled, base.announcement.text, base.announcement.link, base.announcement.level]);
    if ('enabled' in a) out.announcement.enabled = bool(a.enabled, 'announcement.enabled');
    if ('text' in a) out.announcement.text = text(a.text, 'announcement.text', 280);
    if ('link' in a) out.announcement.link = url(a.link, 'announcement.link');
    if ('level' in a) {
      if (a.level !== 'info' && a.level !== 'success' && a.level !== 'warning') throw bad('announcement.level', 'must be info, success or warning');
      out.announcement.level = a.level;
    }
    if (out.announcement.enabled && !out.announcement.text) throw bad('announcement.text', 'is required while the announcement is on');
    // New content (or switching it on) must reach people who dismissed the previous one.
    if (before !== JSON.stringify([out.announcement.enabled, out.announcement.text, out.announcement.link, out.announcement.level])) {
      out.announcement.version = String(Date.now());
    }
  }
  const f = patch.features;
  if (f !== undefined) {
    if (!isObj(f)) throw bad('features', 'must be an object');
    for (const k of ['signups', 'uploads', 'comments', 'partnerApplications'] as const) {
      if (k in f) out.features[k] = bool(f[k], `features.${k}`);
    }
  }
  const rw = patch.rewards;
  if (rw !== undefined) {
    if (!isObj(rw)) throw bad('rewards', 'must be an object');
    if ('enabled' in rw) out.rewards.enabled = bool(rw.enabled, 'rewards.enabled');
    if ('unitsPerPoint' in rw) out.rewards.unitsPerPoint = num(rw.unitsPerPoint, 'rewards.unitsPerPoint', 1, 100_000_000);
    if ('minPointsPerSale' in rw) out.rewards.minPointsPerSale = Math.round(num(rw.minPointsPerSale, 'rewards.minPointsPerSale', 1, 1000));
    if ('maxPointsPerSale' in rw) out.rewards.maxPointsPerSale = Math.round(num(rw.maxPointsPerSale, 'rewards.maxPointsPerSale', 0, 100_000));
    if ('holdDays' in rw) out.rewards.holdDays = Math.round(num(rw.holdDays, 'rewards.holdDays', 0, 90));
    if ('redeemThreshold' in rw) out.rewards.redeemThreshold = Math.round(num(rw.redeemThreshold, 'rewards.redeemThreshold', 0, 1_000_000));
    if (out.rewards.maxPointsPerSale > 0 && out.rewards.maxPointsPerSale < out.rewards.minPointsPerSale) {
      throw bad('rewards.maxPointsPerSale', 'cannot be lower than the minimum points per sale (use 0 for no cap)');
    }
  }
  const ci = patch.checkIn;
  if (ci !== undefined) {
    if (!isObj(ci)) throw bad('checkIn', 'must be an object');
    if ('enabled' in ci) out.checkIn.enabled = bool(ci.enabled, 'checkIn.enabled');
    if ('dailyPoints' in ci) out.checkIn.dailyPoints = Math.round(num(ci.dailyPoints, 'checkIn.dailyPoints', 0, 100));
    if ('streakDays' in ci) out.checkIn.streakDays = Math.round(num(ci.streakDays, 'checkIn.streakDays', 0, 60));
    if ('streakBonus' in ci) out.checkIn.streakBonus = Math.round(num(ci.streakBonus, 'checkIn.streakBonus', 0, 1000));
    if (out.checkIn.enabled && out.checkIn.dailyPoints + out.checkIn.streakBonus <= 0) throw bad('checkIn.dailyPoints', 'must be above 0 while check-in is on (or turn check-in off)');
  }
  const pr = patch.promotions;
  if (pr !== undefined) {
    if (!isObj(pr)) throw bad('promotions', 'must be an object');
    if ('enabled' in pr) out.promotions.enabled = bool(pr.enabled, 'promotions.enabled');
    if ('payWindowHours' in pr) out.promotions.payWindowHours = Math.round(num(pr.payWindowHours, 'promotions.payWindowHours', 1, 720));
    if ('maxOpenPerUser' in pr) out.promotions.maxOpenPerUser = Math.round(num(pr.maxOpenPerUser, 'promotions.maxOpenPerUser', 1, 50));
  }
  const p = patch.app;
  if (p !== undefined) {
    if (!isObj(p)) throw bad('app', 'must be an object');
    if ('minVersion' in p) out.app.minVersion = version(p.minVersion, 'app.minVersion');
    if ('latestVersion' in p) out.app.latestVersion = version(p.latestVersion, 'app.latestVersion');
    if ('updateUrl' in p) out.app.updateUrl = url(p.updateUrl, 'app.updateUrl');
    if ('updateMessage' in p) out.app.updateMessage = text(p.updateMessage, 'app.updateMessage', 300);
    if (out.app.minVersion && out.app.latestVersion && compareVersions(out.app.minVersion, out.app.latestVersion) > 0) {
      throw bad('app.minVersion', 'cannot be higher than the latest version');
    }
  }
  const pp = patch.appPopup;
  if (pp !== undefined) {
    if (!isObj(pp)) throw bad('appPopup', 'must be an object');
    const before = JSON.stringify([base.appPopup.enabled, base.appPopup.title, base.appPopup.message, base.appPopup.buttonLabel]);
    if ('enabled' in pp) out.appPopup.enabled = bool(pp.enabled, 'appPopup.enabled');
    if ('firstAfterSeconds' in pp) out.appPopup.firstAfterSeconds = Math.round(num(pp.firstAfterSeconds, 'appPopup.firstAfterSeconds', 0, 3600));
    if ('repeatEveryHours' in pp) out.appPopup.repeatEveryHours = num(pp.repeatEveryHours, 'appPopup.repeatEveryHours', 0.1, 24 * 90);
    if ('maxTimes' in pp) out.appPopup.maxTimes = Math.round(num(pp.maxTimes, 'appPopup.maxTimes', 0, 1000));
    if ('quietDaysAfterDownload' in pp) out.appPopup.quietDaysAfterDownload = Math.round(num(pp.quietDaysAfterDownload, 'appPopup.quietDaysAfterDownload', 0, 365));
    if ('audience' in pp) {
      if (pp.audience !== 'android' && pp.audience !== 'mobile' && pp.audience !== 'all') throw bad('appPopup.audience', 'must be android, mobile or all');
      out.appPopup.audience = pp.audience;
    }
    if ('title' in pp) out.appPopup.title = text(pp.title, 'appPopup.title', 80);
    if ('message' in pp) out.appPopup.message = text(pp.message, 'appPopup.message', 240);
    if ('buttonLabel' in pp) out.appPopup.buttonLabel = text(pp.buttonLabel, 'appPopup.buttonLabel', 30);
    if (out.appPopup.enabled && (!out.appPopup.title || !out.appPopup.buttonLabel)) throw bad('appPopup.title', 'a title and a button label are required while the pop-up is on');
    // Switching it on, new wording, or an explicit "show again" must reach people who closed the earlier one.
    const after = JSON.stringify([out.appPopup.enabled, out.appPopup.title, out.appPopup.message, out.appPopup.buttonLabel]);
    if (before !== after || pp.showAgain === true) out.appPopup.version = String(Date.now());
  }
  const an2 = patch.analytics;
  if (an2 !== undefined) {
    if (!isObj(an2)) throw bad('analytics', 'must be an object');
    if ('enabled' in an2) out.analytics.enabled = bool(an2.enabled, 'analytics.enabled');
    if ('retentionDays' in an2) out.analytics.retentionDays = Math.round(num(an2.retentionDays, 'analytics.retentionDays', 7, 730));
    if ('respectDoNotTrack' in an2) out.analytics.respectDoNotTrack = bool(an2.respectDoNotTrack, 'analytics.respectDoNotTrack');
  }
  return out;
}

/** -1 / 0 / 1 — compares dotted numeric versions ("1.10.0" > "1.9.2"); a missing part counts as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** Reads the stored document. The announcement version is restored as saved — applying the stored values over the
 *  defaults would otherwise look like a content change and mint a new version on every load. */
function parseStored(raw: string): SiteSettings {
  const doc = JSON.parse(raw);
  const out = applySettingsPatch(DEFAULT_SETTINGS, doc);
  const v = isObj(doc) && isObj(doc.announcement) ? doc.announcement.version : undefined;
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) out.announcement.version = v;
  const pv = isObj(doc) && isObj(doc.appPopup) ? doc.appPopup.version : undefined;
  if (typeof pv === 'string' && /^\d{1,20}$/.test(pv)) out.appPopup.version = pv;
  return out;
}

const KEY = 'site';
const TTL_MS = 15_000;
let cache: { at: number; value: SiteSettings } | null = null;

/** Current settings (cached ~15 s per instance). Never throws: if the table is unreachable the defaults apply. */
export async function getSettings(): Promise<SiteSettings> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.value;
  let value = DEFAULT_SETTINGS;
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
    if (row?.value) value = parseStored(row.value);
  } catch (err) {
    console.error('could not load site settings, using defaults', err);
  }
  cache = { at: Date.now(), value };
  return value;
}

export async function getSettingsRecord(): Promise<{ settings: SiteSettings; updatedAt: Date | null; updatedBy: string }> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const settings = row?.value ? parseStored(row.value) : DEFAULT_SETTINGS;
  return { settings, updatedAt: row?.updatedAt ?? null, updatedBy: row?.updatedBy ?? '' };
}

/** Validates `patch` against the stored settings, saves the result, and returns it. */
export async function saveSettings(patch: unknown, adminEmail: string): Promise<SiteSettings> {
  const { settings: current } = await getSettingsRecord();
  const next = applySettingsPatch(current, patch);
  await prisma.appSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: JSON.stringify(next), updatedBy: adminEmail },
    update: { value: JSON.stringify(next), updatedAt: new Date(), updatedBy: adminEmail },
  });
  cache = { at: Date.now(), value: next };
  return next;
}

export function clearSettingsCache(): void {
  cache = null;
}

/** Which top-level sections differ — for the audit trail ("guestPrompt, maintenance"). */
export function changedSections(a: SiteSettings, b: SiteSettings): string[] {
  return (Object.keys(a) as Array<keyof SiteSettings>).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}
