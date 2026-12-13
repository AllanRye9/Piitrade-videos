import { useCallback, useEffect, useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { API_BASE } from '../lib/config';
import { useSiteConfig } from '../lib/siteConfig';
import { trackAction } from '../lib/visitTracking';

/**
 * "Get the app" pop-up for the home page. Timing, audience and wording come from Admin → Settings → App download
 * pop-up; the file comes from Admin → Mobile app. It never appears inside the app itself, nor when there is no
 * published APK, and what each person has seen is remembered in their own browser only.
 */
const KEY = 'piitrade_app_popup';
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

interface Memory {
  version: string;
  shown: number;
  lastShown: number;
  lastDownload: number;
}

function load(version: string): Memory {
  try {
    const m = JSON.parse(localStorage.getItem(KEY) || 'null') as Memory | null;
    // New wording or "show again to everyone" (a new version) wipes what was remembered.
    if (m && m.version === version) return m;
  } catch {
    /* unreadable: start over */
  }
  return { version, shown: 0, lastShown: 0, lastDownload: 0 };
}
function save(m: Memory) {
  try {
    localStorage.setItem(KEY, JSON.stringify(m));
  } catch {
    /* private mode: it simply may show again next visit */
  }
}

function insideApp(): boolean {
  const w = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (w.Capacitor?.isNativePlatform?.()) return true;
  return !!window.matchMedia?.('(display-mode: standalone)').matches;
}

function audienceMatches(a: 'android' | 'mobile' | 'all'): boolean {
  const ua = navigator.userAgent || '';
  if (a === 'all') return true;
  if (a === 'mobile') return /Android|iPhone|iPad|iPod|Mobi/i.test(ua);
  return /Android/i.test(ua);
}

const fmtMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(bytes > 99 * 1024 * 1024 ? 0 : 1)} MB`;

export default function AppDownloadPopup() {
  const { appPopup: cfg, app } = useSiteConfig();
  const release = app.download ?? null;
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!cfg.enabled || !release || insideApp() || !audienceMatches(cfg.audience)) return;
    const mem = load(cfg.version);
    if (cfg.maxTimes > 0 && mem.shown >= cfg.maxTimes) return;
    const now = Date.now();
    if (mem.lastDownload && now - mem.lastDownload < cfg.quietDaysAfterDownload * DAY) return;
    const nextAllowed = mem.lastShown ? mem.lastShown + cfg.repeatEveryHours * HOUR : 0;
    const wait = Math.max(cfg.firstAfterSeconds * 1000, nextAllowed - now);
    if (wait > 2 * DAY) return; // would not fire during this visit anyway
    const t = setTimeout(() => {
      if (document.visibilityState !== 'visible') return;
      const m = load(cfg.version);
      m.shown += 1;
      m.lastShown = Date.now();
      save(m);
      trackAction('app_popup_shown', { path: '/' });
      setOpen(true);
    }, wait);
    return () => clearTimeout(t);
  }, [cfg, release]);

  const close = useCallback(() => {
    setOpen(false);
    trackAction('app_popup_dismiss', { path: '/' });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  if (!open || !release) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="app-popup-title" onClick={close}>
      <div className="safe-bottom w-full max-w-sm rounded-sheet bg-sheet border border-line shadow-float p-5 animate-status-in" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <span className="w-12 h-12 shrink-0 rounded-card bg-brand-orange grid place-items-center text-white">
            <Smartphone size={24} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="app-popup-title" className="text-fg font-extrabold text-lg leading-tight">{cfg.title}</h2>
            <p className="text-fg-muted text-sm mt-1">{cfg.message}</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="shrink-0 -mr-1 -mt-1 w-9 h-9 grid place-items-center text-fg-muted hover:text-white">
            <X size={20} />
          </button>
        </div>
        <a
          href={`${API_BASE}${release.url}`}
          download
          onClick={() => {
            const m = load(cfg.version);
            m.lastDownload = Date.now();
            save(m);
            trackAction('app_download', { path: '/' });
            setOpen(false);
          }}
          className="mt-4 flex items-center justify-center gap-2 rounded-full bg-brand-orange px-4 py-3 text-sm font-bold text-white"
        >
          <Download size={18} /> {cfg.buttonLabel}
        </a>
        <p className="mt-2 text-center text-[11px] text-fg-faint">
          Version {release.version}
          {release.size > 0 ? ` · ${fmtMb(release.size)}` : ''} · Android
        </p>
        <button type="button" onClick={close} className="mt-1 w-full py-2 text-sm text-fg-muted hover:text-white">
          Not now
        </button>
      </div>
    </div>
  );
}
