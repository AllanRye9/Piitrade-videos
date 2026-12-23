import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevronUp, ChevronDown } from 'lucide-react';
import type { Video } from '../../lib/types';
import VideoCard from './VideoCard';
import DesktopCommentsPanel from './DesktopCommentsPanel';

interface Props {
  videos: Video[];
  /** Called (repeatedly-safe — the caller debounces/no-ops as needed)
   *  once the viewer scrolls within a few videos of the end of what's
   *  currently loaded, so the next page can be fetched before they
   *  actually hit it. */
  onNearEnd?: () => void;
  /** Called after the server recorded "Not interested" for a video, so the list can drop it. */
  onNotInterested?: (videoId: string) => void;
}

// How many videos from the end of the loaded list triggers a fetch of
// the next page — high enough that the next page is likely ready
// before the viewer scrolls past the last loaded video.
const NEAR_END_THRESHOLD = 3;

export default function VideoFeed({ videos, onNearEnd, onNotInterested }: Props) {
  const navigate = useNavigate();
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [comments, setComments] = useState<{ video: Video; onCountChange: (count: number) => void } | null>(null);
  const openDesktopComments = useCallback((video: Video, onCountChange: (count: number) => void) => setComments({ video, onCountChange }), []);
  const closeDesktopComments = useCallback(() => setComments(null), []);

  useEffect(() => {
    if (onNearEnd && videos.length > 0 && activeIndex >= videos.length - NEAR_END_THRESHOLD) {
      onNearEnd();
    }
  }, [activeIndex, videos.length, onNearEnd]);

  useEffect(() => {
    if (comments && videos[activeIndex]?.id !== comments.video.id) setComments(null);
  }, [activeIndex, comments, videos]);

  useEffect(() => {
    if (!comments || typeof window.matchMedia !== 'function') return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onBreakpointChange = (event: MediaQueryListEvent) => {
      if (!event.matches) setComments(null);
    };
    if (typeof desktop.addEventListener === 'function') {
      desktop.addEventListener('change', onBreakpointChange);
      return () => desktop.removeEventListener('change', onBreakpointChange);
    }
    desktop.addListener(onBreakpointChange);
    return () => desktop.removeListener(onBreakpointChange);
  }, [comments]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // IntersectionObserver is supported by every evergreen browser but
    // missing from a handful of very old / embedded webviews. Rather
    // than crash there, fall back to always treating the first video
    // as active — it still plays, it just won't auto-advance as the
    // user scrolls on that particular browser.
    if (typeof IntersectionObserver === 'undefined') {
      setActiveIndex(0);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > 0.6) {
            const idx = Number((entry.target as HTMLElement).dataset.index);
            if (!Number.isNaN(idx)) setActiveIndex(idx);
          }
        }
      },
      { root: container, threshold: [0.6] }
    );

    const children = Array.from(container.children) as HTMLElement[];
    children.forEach((child) => observer.observe(child));

    return () => observer.disconnect();
  }, [videos.length]);

  const goTo = useCallback(
    (index: number) => {
      const container = containerRef.current;
      if (!container) return;
      const clamped = Math.max(0, Math.min(videos.length - 1, index));
      const target = container.children[clamped] as HTMLElement | undefined;
      if (target) container.scrollTo({ top: target.offsetTop, behavior: 'smooth' });
    },
    [videos.length]
  );

  // A suggestion that is already in this feed is scrolled to; any other opens on its own page.
  const pickRelated = useCallback(
    (picked: Video) => {
      const i = videos.findIndex((v) => v.id === picked.id);
      if (i >= 0) goTo(i);
      else navigate(`/v/${picked.id}`);
    },
    [videos, goTo, navigate]
  );

  // Arrow keys step through the feed on desktop; ignored while typing in a field or when a dialog is open.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      goTo(activeIndex + (e.key === 'ArrowDown' ? 1 : -1));
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeIndex, goTo]);

  const arrow =
    'flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-fg hover:bg-white/20 disabled:opacity-30 disabled:pointer-events-none';

  return (
    <div className="relative flex h-full w-full min-w-0">
      <div ref={containerRef} className="h-full min-w-0 flex-1 overflow-y-scroll snap-y-mandatory no-scrollbar">
        {videos.map((video, i) => (
          <div key={video.id} data-index={i} className="h-full w-full snap-start flex justify-center lg:py-3">
            <div className="relative h-full w-full max-w-[440px] lg:max-w-[460px]">
              <VideoCard video={video} onNotInterested={onNotInterested} active={i === activeIndex} near={Math.abs(i - activeIndex) <= 2} railOutside commentsPaneOpen={!!comments} onOpenDesktopComments={openDesktopComments} />
            </div>
          </div>
        ))}
      </div>
      {comments && <DesktopCommentsPanel video={comments.video} onClose={closeDesktopComments} onCountChange={comments.onCountChange} onPickRelated={pickRelated} />}
      {!comments && (
        <div className="hidden lg:flex absolute right-5 top-1/2 -translate-y-1/2 flex-col gap-3">
          <button type="button" onClick={() => goTo(activeIndex - 1)} disabled={activeIndex <= 0} aria-label="Previous video" className={arrow}>
            <ChevronUp size={22} />
          </button>
          <button type="button" onClick={() => goTo(activeIndex + 1)} disabled={activeIndex >= videos.length - 1} aria-label="Next video" className={arrow}>
            <ChevronDown size={22} />
          </button>
        </div>
      )}
    </div>
  );
}
