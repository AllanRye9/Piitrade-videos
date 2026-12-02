import { useCallback, useEffect, useRef, useState } from 'react';
import ErrorBoundary from '../../components/ErrorBoundary';
import type { Video } from '../../lib/types';
import ActionRail from './watch/ActionRail';
import { useNotice } from './watch/hooks/useNotice';
import { useVideoActions } from './watch/hooks/useVideoActions';
import { useVideoPlayer } from './watch/hooks/useVideoPlayer';
import { useWatchFeed } from './watch/hooks/useWatchFeed';
import { useWatchNavigation } from './watch/hooks/useWatchNavigation';
import NavArrows from './watch/NavArrows';
import NextPreload from './watch/NextPreload';
import SidePanel from './watch/SidePanel';
import type { Tab, WatchPageProps } from './watch/types';
import VideoStage from './watch/VideoStage';

/**
 * Watch page:
 *
 *   [ video ] [ action rail ]  [^][v]  |  Comments | You may like
 *                                      |  (comments, or a grid of related videos)
 *
 * Under 1024px wide the rail floats over the video and the side panel moves below it.
 * Everything a server can get wrong (missing lists, partial rows, failed requests) ends in a message or an
 * empty state here, never in an exception. The pieces live in ./watch.
 */
function WatchPageInner({ videoId, onOpenAccount, onOpenTag, onVideoChange, onClose }: WatchPageProps) {
  const [tab, setTab] = useState<Tab>('comments');
  const stageRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);

  const { notice, notify } = useNotice();
  const feed = useWatchFeed({ videoId, notify });
  const { video, patch } = feed;
  const player = useVideoPlayer(video?.id);
  const actions = useVideoActions({ video, patch, notify, onOpenAccount });
  useWatchNavigation(stageRef, feed.go, player.toggleMute);

  // Keeps the address bar in step with the video on screen.
  const onVideoChangeRef = useRef(onVideoChange);
  onVideoChangeRef.current = onVideoChange;
  useEffect(() => {
    if (video) onVideoChangeRef.current?.(video);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video?.id]);

  const setCommentCount = useCallback((id: string, comments: number) => patch(id, { comments }), [patch]);

  const { openVideo } = feed;
  const pickRelated = useCallback(
    (v: Video) => {
      openVideo(v);
      panelRef.current?.scrollTo?.({ top: 0 });
      window.scrollTo?.({ top: 0, behavior: 'smooth' });
    },
    [openVideo]
  );

  const showComments = () => {
    setTab('comments');
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  };

  if (feed.status === 'loading' && !video) {
    return (
      <div className="min-h-[100dvh] bg-black text-white flex items-center justify-center" aria-busy="true">
        <p className="text-white/60 text-sm">Loading videos…</p>
      </div>
    );
  }
  if (feed.status === 'error' || feed.status === 'empty' || !video) {
    return (
      <div role={feed.status === 'error' ? 'alert' : undefined} className="min-h-[100dvh] bg-black text-white flex flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-lg font-semibold">{feed.status === 'empty' ? 'No videos yet' : 'Could not load videos'}</p>
        {feed.error && <p className="text-sm text-white/60 max-w-sm">{feed.error}</p>}
        <button type="button" onClick={() => void feed.load()} className="mt-2 px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold">
          {feed.status === 'empty' ? 'Refresh' : 'Try again'}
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
      {/* touch-none: on phones a swipe on the video changes video; the Comments button scrolls to the panel. */}
      <section ref={stageRef} className="relative flex-1 min-w-0 flex justify-center lg:py-4 touch-none lg:touch-auto" aria-label="Video">
        <div className="relative flex items-end h-[100dvh] w-full lg:h-full lg:w-auto lg:gap-4">
          <VideoStage video={video} player={player} onClose={onClose} onOpenAccount={actions.openAccount} onOpenTag={onOpenTag} onOpenProduct={actions.openProduct} />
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
        <NavArrows canGoPrev={feed.canGoPrev} canGoNext={feed.canGoNext} onGo={feed.go} />
      </section>

      <SidePanel video={video} tab={tab} onTab={setTab} panelRef={panelRef} onCountChange={setCommentCount} onPickRelated={pickRelated} onNotify={notify} />

      <NextPreload video={feed.next} />

      {notice && (
        <div role="status" className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-full bg-neutral-800 px-4 py-2 text-sm shadow-lg">
          {notice}
        </div>
      )}
    </div>
  );
}

/** Wrapped so a rendering error shows "Try again" instead of a white screen. */
export default function WatchPage(props: WatchPageProps) {
  return (
    <ErrorBoundary>
      <WatchPageInner {...props} />
    </ErrorBoundary>
  );
}
