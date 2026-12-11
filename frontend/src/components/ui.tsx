import { useEffect, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Heart, MessageCircle, Play, X, Eye } from 'lucide-react';
import type { Video } from '../lib/types';
import { mediaUrl } from '../lib/config';
import { compactCount } from '../lib/format';

/**
 * Shared building blocks for the consumer app (the admin dashboard has its own, see admin/ui.tsx).
 * One definition of "a sheet", "a page header" and "a video thumbnail" so every screen looks and
 * behaves the same.
 */

/* ------------------------------------------------------------------ */
/* Sheet — bottom sheet on phones, centred dialog from `sm` up.        */
/* ------------------------------------------------------------------ */

interface SheetProps {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  /** Label for the close button (screen readers). */
  closeLabel?: string;
  /** Left-hand header slot, replaces the title (e.g. a back button). */
  headerLeft?: ReactNode;
  /** Right-hand header slot, placed before the close button. */
  headerRight?: ReactNode;
  /** Tailwind max-width class for the dialog on `sm`+ screens. */
  widthClass?: string;
  /** Tailwind z-index class. */
  zClass?: string;
  /** Whether tapping the backdrop closes the sheet. */
  dismissOnScrim?: boolean;
  /** Extra classes for the scrolling body wrapper. */
  bodyClass?: string;
  /** Rendered below the scrolling body, pinned (e.g. a composer). */
  footer?: ReactNode;
}

export function Sheet({
  title,
  onClose,
  children,
  closeLabel = 'Close',
  headerLeft,
  headerRight,
  widthClass = 'sm:max-w-md',
  zClass = 'z-50',
  dismissOnScrim = true,
  bodyClass = '',
  footer,
}: SheetProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className={`fixed inset-0 ${zClass} flex items-end sm:items-center sm:justify-center scrim backdrop-blur-sm`}
      onClick={dismissOnScrim ? onClose : undefined}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
        onClick={(e) => e.stopPropagation()}
        className={`animate-sheet-in safe-bottom safe-left safe-right modal-max-h-90 w-full ${widthClass} sm:max-h-[640px] bg-sheet text-fg rounded-t-sheet sm:rounded-card shadow-float ring-1 ring-line flex flex-col overflow-hidden`}
      >
        {/* Grab handle: phones only, purely a "this is a sheet" cue. */}
        <div className="sm:hidden flex justify-center pt-2" aria-hidden="true">
          <span className="h-1 w-9 rounded-full bg-white/20" />
        </div>
        <div className="flex items-center gap-2 px-4 pt-2 pb-3 sm:pt-3 border-b border-line shrink-0">
          <div className="flex-1 min-w-0 text-[15px] font-bold truncate">{headerLeft ?? title}</div>
          {headerRight}
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="tap-target -mr-2 flex items-center justify-center rounded-full text-fg-muted hover:text-fg"
          >
            <X size={20} />
          </button>
        </div>
        <div className={`flex-1 min-h-0 overflow-y-auto themed-scroll ${bodyClass}`}>{children}</div>
        {footer}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* PageHeader — back arrow, title, optional right-hand actions.        */
/* ------------------------------------------------------------------ */

export function PageHeader({
  to = '/',
  backLabel = 'Back to feed',
  title,
  right,
}: {
  to?: string;
  backLabel?: string;
  title: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className="safe-top safe-left safe-right shrink-0 border-b border-line bg-canvas/95 backdrop-blur">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center gap-2 px-3">
        <Link to={to} aria-label={backLabel} className="tap-target -ml-2 flex items-center justify-center rounded-full text-fg hover:bg-white/5">
          <ArrowLeft size={22} />
        </Link>
        <h1 className="flex-1 min-w-0 truncate text-[17px] font-extrabold tracking-tight">{title}</h1>
        {right}
      </div>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Empty / loading / error states                                      */
/* ------------------------------------------------------------------ */

export function EmptyState({
  icon,
  title,
  hint,
  action,
}: {
  icon?: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center text-center gap-2 px-8 py-14">
      {icon && <span className="mb-1 flex h-14 w-14 items-center justify-center rounded-full bg-raised text-fg-faint">{icon}</span>}
      <p className="text-[15px] font-bold text-fg">{title}</p>
      {hint && <p className="max-w-xs text-sm text-fg-muted leading-snug">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function StatusLine({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'error' }) {
  return (
    <p role={tone === 'error' ? 'alert' : 'status'} className={`text-sm text-center px-6 py-10 ${tone === 'error' ? 'text-like' : 'text-fg-muted'}`}>
      {children}
    </p>
  );
}

export function TileGridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 px-3 sm:px-4 pb-6" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="skeleton aspect-[9/16] rounded-tile" />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

export const btnPrimary =
  'inline-flex items-center justify-center gap-1.5 rounded-full bg-brand-orange px-5 h-10 text-sm font-bold text-white hover:brightness-110 active:brightness-95 disabled:opacity-50 disabled:pointer-events-none';
export const btnSecondary =
  'inline-flex items-center justify-center gap-1.5 rounded-full bg-white/10 px-5 h-10 text-sm font-bold text-fg hover:bg-white/15 disabled:opacity-50 disabled:pointer-events-none';
export const inputBase =
  'w-full rounded-full bg-raised ring-1 ring-line px-4 py-2.5 text-sm text-fg outline-none placeholder:text-fg-faint focus:ring-brand-orange/70';

/* ------------------------------------------------------------------ */
/* MediaFrame — an image shown whole, never cropped.                   */
/* ------------------------------------------------------------------ */

/**
 * Shows `src` inside its box with `object-contain`, so nothing is cropped, stretched or enlarged.
 * A blurred, dimmed copy fills the leftover bars so mixed aspect ratios still look intentional.
 */
export function MediaFrame({ src, className = '' }: { src: string; className?: string }) {
  return (
    <div className={`relative h-full w-full overflow-hidden bg-stage ${className}`}>
      <img src={src} alt="" aria-hidden="true" loading="lazy" className="media-backdrop" />
      <img src={src} alt="" loading="lazy" className="relative h-full w-full object-contain" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* VideoTile / VideoGrid — the one thumbnail used by every list.       */
/* ------------------------------------------------------------------ */

export function VideoTile({ video, onOpen, showViews = false }: { video: Video; onOpen: (v: Video) => void; showViews?: boolean }) {
  const poster = mediaUrl(video.poster);
  return (
    <button
      type="button"
      onClick={() => onOpen(video)}
      aria-label={`Play ${video.title || 'untitled video'}`}
      className="group relative aspect-[9/16] w-full overflow-hidden rounded-tile bg-raised text-left ring-1 ring-line focus-visible:outline-offset-0"
    >
      {poster ? (
        <MediaFrame src={poster} />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-raised">
          <Play className="text-fg-faint" size={28} />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 pb-2 pt-8 pointer-events-none">
        <p className="line-clamp-2 text-[12px] font-semibold leading-snug text-white">{video.title || 'Untitled'}</p>
        <div className="mt-1 flex items-center gap-2.5 text-[11px] font-medium text-white/80">
          {showViews && (
            <span className="flex items-center gap-1">
              <Eye size={11} /> {compactCount(video.views)}
            </span>
          )}
          <span className="flex items-center gap-1">
            <Heart size={11} fill={video.liked ? 'currentColor' : 'none'} className={video.liked ? 'text-like' : ''} /> {compactCount(video.likes)}
          </span>
          <span className="flex items-center gap-1">
            <MessageCircle size={11} /> {compactCount(video.comments)}
          </span>
        </div>
      </div>
    </button>
  );
}

export function VideoGrid({ videos, onOpen }: { videos: Video[]; onOpen: (v: Video) => void }) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2 sm:gap-3 px-3 sm:px-4 pb-6">
      {videos.map((v) => (
        <VideoTile key={v.id} video={v} onOpen={onOpen} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* PreviewOverlay — full-screen player opened from a grid.             */
/* ------------------------------------------------------------------ */

export function PreviewFrame({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 bg-stage sm:bg-black/90 sm:backdrop-blur-sm flex items-center justify-center" role="dialog" aria-modal="true" aria-label="Video preview">
      <div className="relative h-full w-full sm:h-[94dvh] sm:max-h-[920px] sm:w-[440px] sm:rounded-card sm:overflow-hidden bg-stage sm:shadow-float">
        {children}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close preview"
          className="tap-target safe-top absolute top-3 left-3 z-10 flex items-center justify-center rounded-full bg-black/45 text-white backdrop-blur"
        >
          <ArrowLeft size={20} />
        </button>
      </div>
    </div>
  );
}
