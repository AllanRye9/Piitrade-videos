import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import ErrorBoundary from '../../components/ErrorBoundary';
import type { Video } from '../../lib/types';
import ActionRail from './watch/ActionRail';
import SidePanel from './watch/SidePanel';
import type { Tab } from './watch/SidePanel';
import VideoStage from './watch/VideoStage';
import { useNotice } from './watch/useNotice';
import { usePlaylist } from './watch/usePlaylist';
import { usePreloadNext } from './watch/usePreloadNext';
import { useVideoActions } from './watch/useVideoActions';
import { useWatchShortcuts } from './watch/useWatchShortcuts';

/**
 * Desktop-style watch page:
 *
 *   [ video ] [ action rail ]  [^][v]  |  Comments | You may like
 *                                      |  (comments, or a grid of related videos)
 *
 * Under 1024px wide the rail floats over the video and the side panel moves below it.
 * Everything a server can get wrong (missing lists, partial rows, failed requests) ends in a message or an
 * empty state here, never in an exception. The pieces live in ./watch.
 */

interface Props {
  /** Video to open first (e.g. from /v/:id). Without it the page opens on the latest feed. */
  videoId?: string;
  onOpenAccount?: (handle: string) => void;
  /** When given, hashtags become buttons; otherwise they are plain text. */
  onOpenTag?: (tag: string) => void;
  /** Called whenever the video on screen changes (to keep the address bar in step). */
  onVideoChange?: (video: Video) => void;
  onClose?: () => void;
}

const navButton =
  'w-14 h-14 rounded-full bg-neutral-800/90 hover:bg-neutral-700 disabled:opacity-30 disabled:hover:bg-neutral-800/90 flex items-center justify-center';

function WatchPageInner({ videoId, onOpenAccount, onOpenTag, onVideoChange, onClose }: Props) {
  const { notice, notify } = useNotice();
  const { list, index, video, hasMore, status, error, load, go, select, patch } = usePlaylist(videoId, notify);
  const actions = useVideoActions({ video, patch, notify, onOpenAccount });
  const [tab, setTab] = useState<Tab>('comments');
  const [muted, setMuted] = useState(true);
  const panelRef = useRef<HTMLElement>(null);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  useWatchShortcuts(go, toggleMute);
  usePreloadNext(list[index + 1]);

  // Keeps the address bar in step with the video on screen.
  const onVideoChangeRef = useRef(onVideoChange);
  onVideoChangeRef.current = onVideoChange;
  const currentId = video?.id;
  useEffect(() => {
    if (video) onVideoChangeRef.current?.(video);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId]);

  const pickRelated = useCallback(
    (v: Video) => {
      select(v);
      panelRef.current?.scrollTo?.({ top: 0 });
      window.scrollTo?.({ top: 0, behavior: 'smooth' });
    },
    [select]
  );

  const showComments = () => {
    setTab('comments');
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  if (status === 'loading' && !video) {
    return (
      <div className="min-h-[100dvh] bg-black text-white flex items-center justify-center" aria-busy="true">
        <p className="text-white/60 text-sm">Loading videos…</p>
      </div>
    );
  }
  if (status === 'error' || status === 'empty' || !video) {
    return (
      <div role={status === 'error' ? 'alert' : undefined} className="min-h-[100dvh] bg-black text-white flex flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-lg font-semibold">{status === 'empty' ? 'No videos yet' : 'Could not load videos'}</p>
        {error && <p className="text-sm text-white/60 max-w-sm">{error}</p>}
        <button type="button" onClick={() => void load()} className="mt-2 px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold">
          {status === 'empty' ? 'Refresh' : 'Try again'}
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className="text-sm text-white/50 hover:text-white">
            Back
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="bg-black text-white min-h-[100dvh] lg:h-[100dvh] lg:overflow-hidden flex flex-col lg:flex-row">
      <section className="relative flex-1 min-w-0 flex justify-center lg:py-4" aria-label="Video">
        <div className="relative flex items-end h-[100dvh] w-full lg:h-full lg:w-auto lg:gap-4">
          <VideoStage
            key={video.id}
            video={video}
            muted={muted}
            onToggleMute={toggleMute}
            onOpenAccount={actions.openAccount}
            onOpenProduct={actions.openProduct}
            onOpenTag={onOpenTag}
            onClose={onClose}
          />
          <ActionRail
            video={video}
            showFollow={actions.showFollow}
            onOpenAccount={actions.openAccount}
            onFollow={actions.follow}
            onLike={actions.toggleLike}
            onComments={showComments}
            onFavorite={actions.toggleFavorite}
            onShare={actions.share}
          />
        </div>

        <div className="hidden lg:flex absolute right-6 top-1/2 -translate-y-1/2 flex-col gap-3">
          <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous video" className={navButton}>
            <ChevronUp size={26} />
          </button>
          <button type="button" onClick={() => go(1)} disabled={index >= list.length - 1 && !hasMore} aria-label="Next video" className={navButton}>
            <ChevronDown size={26} />
          </button>
        </div>
      </section>

      <SidePanel
        video={video}
        tab={tab}
        onTabChange={setTab}
        onPickRelated={pickRelated}
        onCommentCount={(n) => patch(video.id, { comments: n })}
        onNotify={notify}
        panelRef={panelRef}
      />

      {notice && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-full bg-neutral-800 px-4 py-2 text-sm shadow-lg">
          {notice}
        </div>
      )}
    </div>
  );
}

/** Wrapped so a rendering error shows "Try again" instead of a white screen. */
export default function WatchPage(props: Props) {
  return (
    <ErrorBoundary>
      <WatchPageInner {...props} />
    </ErrorBoundary>
  );
}
