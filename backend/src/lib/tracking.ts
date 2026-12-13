import { prisma } from '../db';
import { getSettings } from './core/settings';

/** What a visitor's browser tells us, boiled down to a few groups. No IP address is read or stored anywhere in this file. */
export interface Client {
  device: 'mobile' | 'tablet' | 'desktop';
  os: string;
  browser: string;
  bot: boolean;
}

const BOT = /bot|crawl|spider|slurp|lighthouse|pagespeed|headless|preview|facebookexternalhit|whatsapp|curl|wget|python-requests|monitor|uptime|gtmetrix|pingdom/i;

export function parseUserAgent(ua: string): Client {
  const u = ua || '';
  const bot = !u || BOT.test(u);
  const tablet = /iPad|Tablet|PlayBook|Silk/i.test(u) || (/Android/i.test(u) && !/Mobile/i.test(u));
  const mobile = /Mobi|iPhone|iPod|Android/i.test(u);
  const device = tablet ? 'tablet' : mobile ? 'mobile' : 'desktop';
  const os = /Windows/i.test(u) ? 'Windows' : /iPhone|iPad|iPod/i.test(u) ? 'iOS' : /Android/i.test(u) ? 'Android' : /CrOS/i.test(u) ? 'ChromeOS' : /Mac OS X|Macintosh/i.test(u) ? 'macOS' : /Linux/i.test(u) ? 'Linux' : 'Other';
  const browser = /FBAN|FBAV|Instagram|TikTok|musical_ly|Line\//i.test(u)
    ? 'In-app browser'
    : /Edg\//i.test(u)
      ? 'Edge'
      : /OPR\/|Opera/i.test(u)
        ? 'Opera'
        : /SamsungBrowser/i.test(u)
          ? 'Samsung Internet'
          : /Firefox|FxiOS/i.test(u)
            ? 'Firefox'
            : /Chrome|CriOS/i.test(u)
              ? 'Chrome'
              : /Safari/i.test(u)
                ? 'Safari'
                : 'Other';
  return { device, os, browser, bot };
}

const COUNTRY_HEADERS = ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-appengine-country', 'x-country-code'];
export function countryFrom(headers: Record<string, string | string[] | undefined>): string {
  for (const h of COUNTRY_HEADERS) {
    const v = headers[h];
    const c = String(Array.isArray(v) ? v[0] : v || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(c) && c !== 'XX' && c !== 'T1') return c;
  }
  return '';
}

export const EVENT_TYPES = new Set([
  'pageview', 'leave', 'video_view', 'like', 'comment', 'share', 'follow', 'search',
  'upload_start', 'upload_done', 'signin_open', 'signup', 'app_popup_shown', 'app_popup_dismiss', 'app_download', 'outbound',
]);

const ID = /^[A-Za-z0-9_-]{8,64}$/;
export const validId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);

/** Keeps the page, never the person: no query string, no hash, and ids in the address become placeholders. */
export function cleanPath(raw: unknown): string {
  let p = String(raw ?? '').split(/[?#]/)[0].trim();
  if (!p.startsWith('/')) p = `/${p}`;
  p = p.replace(/\/+$/, '') || '/';
  if (/^\/v\/[^/]+/.test(p)) p = '/v/:id';
  else if (/^\/u\/[^/]+/.test(p)) p = '/u/:handle';
  else if (/^\/tag\/[^/]+/.test(p)) p = '/tag/:tag';
  else if (/^\/reset-password/.test(p)) p = '/reset-password';
  return p.slice(0, 80);
}

export function cleanRef(raw: unknown): string {
  const v = String(raw ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0].replace(/^www\./, '');
  return /^[a-z0-9.-]{3,60}$/.test(v) ? v : '';
}

export interface IncomingEvent {
  t: string;
  p?: string;
  vid?: string;
  r?: string;
  sec?: number;
  /** First event of a new visit. */
  n?: boolean;
}

export async function record(input: { visitorId: string; visitId: string; events: IncomingEvent[]; client: Client; country: string }): Promise<number> {
  const settings = await getSettings();
  if (!settings.analytics.enabled) return 0;
  const rows = input.events
    .filter((e) => e && EVENT_TYPES.has(e.t))
    .slice(0, 20)
    .map((e) => ({
      visitorId: input.visitorId,
      visitId: input.visitId,
      type: e.t,
      path: cleanPath(e.p),
      videoId: typeof e.vid === 'string' && /^[a-z0-9]{8,40}$/i.test(e.vid) ? e.vid : null,
      ref: e.t === 'pageview' ? cleanRef(e.r) : '',
      seconds: e.t === 'leave' ? Math.max(0, Math.min(3600, Math.round(Number(e.sec) || 0))) : 0,
      country: input.country,
      device: input.client.device,
      os: input.client.os,
      browser: input.client.browser,
    }));
  if (!rows.length) return 0;

  const pageviews = rows.filter((r) => r.type === 'pageview').length;
  const newVisits = input.events.filter((e) => e && e.n === true).length ? 1 : 0;
  const first = rows.find((r) => r.type === 'pageview') ?? rows[0];
  await prisma.visitor.upsert({
    where: { id: input.visitorId },
    create: {
      id: input.visitorId,
      pageviews,
      country: input.country,
      device: input.client.device,
      os: input.client.os,
      browser: input.client.browser,
      firstRef: first.ref || 'direct',
      firstPath: first.path,
    },
    update: { lastSeen: new Date(), pageviews: { increment: pageviews }, visits: { increment: newVisits }, ...(input.country ? { country: input.country } : {}) },
  });
  await prisma.visitEvent.createMany({ data: rows });
  return rows.length;
}

let jobsStarted = false;
/** Deletes tracking rows older than the retention period set in the admin settings. */
export function startTrackingJobs(): void {
  if (jobsStarted) return;
  jobsStarted = true;
  const purge = async () => {
    try {
      const { analytics } = await getSettings();
      const cutoff = new Date(Date.now() - analytics.retentionDays * 24 * 60 * 60 * 1000);
      await prisma.visitEvent.deleteMany({ where: { createdAt: { lt: cutoff } } });
      await prisma.visitor.deleteMany({ where: { lastSeen: { lt: cutoff } } });
    } catch (err) {
      console.error('tracking purge failed', err);
    }
  };
  setTimeout(purge, 60_000).unref();
  setInterval(purge, 6 * 60 * 60 * 1000).unref();
}
