import { API_BASE } from './config';
import { getSiteConfig, loadSiteConfig } from './siteConfig';

/**
 * Visitor and behaviour tracking (shown in Admin → Visitors).
 *
 * What is sent: a random id kept in this browser (so a returning visitor can be told from a new one), the page
 * (never the address bar's query or hash), where the visit came from (a site name only), how long the person was
 * actually on a page, and a short list of actions (watched, liked, shared, signed up…). What is NOT sent: any IP address,
 * name, e-mail or account — the server stores none of that. It stays off when an admin switches it off in Settings, and
 * it honours the browser's "Do Not Track" setting unless an admin chose otherwise.
 */
export type TrackType =
  | 'pageview' | 'leave' | 'video_view' | 'like' | 'comment' | 'share' | 'follow' | 'search'
  | 'upload_start' | 'upload_done' | 'signin_open' | 'signup'
  | 'app_popup_shown' | 'app_popup_dismiss' | 'app_download' | 'outbound';

interface Ev {
  t: TrackType;
  p?: string;
  vid?: string;
  r?: string;
  sec?: number;
  n?: boolean;
}

const VISITOR_KEY = 'piitrade_vid';
const VISIT_KEY = 'piitrade_visit';
const VISIT_GAP_MS = 30 * 60 * 1000;
const memory = new Map<string, string>();

function read(store: 'local' | 'session', key: string): string | null {
  try {
    return (store === 'local' ? localStorage : sessionStorage).getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}
function write(store: 'local' | 'session', key: string, value: string) {
  try {
    (store === 'local' ? localStorage : sessionStorage).setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

function randomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function visitorId(): string {
  let id = read('local', VISITOR_KEY);
  if (!id) {
    id = randomId();
    write('local', VISITOR_KEY, id);
  }
  return id;
}

/** The current visit id, starting a new visit after 30 quiet minutes. Returns whether this call started one. */
function currentVisit(): { id: string; isNew: boolean } {
  const now = Date.now();
  try {
    const raw = read('session', VISIT_KEY);
    if (raw) {
      const v = JSON.parse(raw) as { id: string; last: number };
      if (v.id && now - v.last < VISIT_GAP_MS) {
        write('session', VISIT_KEY, JSON.stringify({ id: v.id, last: now }));
        return { id: v.id, isNew: false };
      }
    }
  } catch {
    /* fall through to a new visit */
  }
  const id = randomId();
  write('session', VISIT_KEY, JSON.stringify({ id, last: now }));
  return { id, isNew: true };
}

function allowed(): boolean {
  if (typeof window === 'undefined') return false;
  if ((navigator as Navigator & { webdriver?: boolean }).webdriver) return false;
  const { analytics } = getSiteConfig();
  if (!analytics.enabled) return false;
  const dnt = navigator.doNotTrack === '1' || (window as unknown as { doNotTrack?: string }).doNotTrack === '1';
  if (analytics.respectDoNotTrack && dnt) return false;
  return true;
}

const queue: Ev[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(final = false) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!queue.length) return;
  const events = queue.splice(0, 20);
  const visit = currentVisit();
  const body = JSON.stringify({ v: visitorId(), s: visit.id, events });
  try {
    // text/plain keeps this a "simple" request: no CORS pre-flight, and it can still be delivered while the page closes.
    void fetch(`${API_BASE}/api/track`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body, keepalive: true }).catch(() => {});
  } catch {
    /* tracking never gets in the way */
  }
  if (queue.length) flush(final);
}

function push(ev: Ev) {
  queue.push(ev);
  if (queue.length >= 10) flush();
  else if (!timer) timer = setTimeout(() => flush(), 4000);
}

// ---- active time on the current page ----
let currentPath = '';
let activeMs = 0;
let activeSince: number | null = null;

function pauseClock() {
  if (activeSince !== null) {
    activeMs += Date.now() - activeSince;
    activeSince = null;
  }
}
function resumeClock() {
  if (activeSince === null && document.visibilityState === 'visible') activeSince = Date.now();
}
function endPage() {
  pauseClock();
  const sec = Math.round(activeMs / 1000);
  if (currentPath && sec > 0) push({ t: 'leave', p: currentPath, sec });
  activeMs = 0;
}

let wired = false;
function wire() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      pauseClock();
      endPage();
      flush(true);
      resumeClock();
    } else {
      resumeClock();
    }
  });
  window.addEventListener('pagehide', () => {
    endPage();
    flush(true);
  });
}

function externalReferrerHost(): string {
  try {
    if (!document.referrer) return '';
    const u = new URL(document.referrer);
    return u.hostname === location.hostname ? '' : u.hostname;
  } catch {
    return '';
  }
}

/** Call on every page change. Waits for the admin settings first, so a switched-off tracker never sends anything. */
export async function trackPageview(pathname: string): Promise<void> {
  if (pathname.startsWith('/const/admin') || pathname.startsWith('/admin')) return;
  await loadSiteConfig();
  if (!allowed()) return;
  wire();
  if (currentPath) endPage();
  currentPath = pathname;
  activeMs = 0;
  activeSince = null;
  resumeClock();
  const visit = currentVisit();
  push({ t: 'pageview', p: pathname, ...(visit.isNew ? { r: externalReferrerHost(), n: true } : {}) });
}

/** Something the visitor did. Safe to call from anywhere; does nothing when tracking is off. */
export function trackAction(type: TrackType, extra: { videoId?: string; path?: string } = {}): void {
  if (!allowed()) return;
  push({ t: type, p: extra.path ?? (typeof location !== 'undefined' ? location.pathname : ''), vid: extra.videoId });
}
