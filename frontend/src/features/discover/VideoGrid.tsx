import { memo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { Heart, Play } from 'lucide-react';
import { compactCount } from '../../lib/format';
import type { usePagedVideos } from '../../lib/usePagedVideos';
import type { Video } from '../../lib/types';
import { media, videoTitle } from '../feed/watch/helpers';

const VideoThumb = memo(function VideoThumb({ video }: { video: Video }) {
  const poster = media(video.poster);
  return (
    <li>
      <Link to={`/watch/${encodeURIComponent(video.id)}`} aria-label={videoTitle(video)} className="group relative block aspect-[3/4] overflow-hidden bg-neutral-900">
        {poster ? (
          <img src={poster} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover transition-opacity group-hover:opacity-90" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-white/30">
            <Play size={28} />
          </span>
        )}
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-xs font-semibold text-white">
          <Heart size={12} /> {compactCount(video.likes)}
        </span>
      </Link>
    </li>
  );
});

/** Thumbnails in a responsive grid; each opens the video. */
export function VideoGrid({ videos }: { videos: Video[] }) {
  return (
    <ul className="grid grid-cols-3 gap-0.5 sm:grid-cols-4 lg:grid-cols-5">
      {videos.map((v) => (
        <VideoThumb key={v.id} video={v} />
      ))}
    </ul>
  );
}

type PagedList = ReturnType<typeof usePagedVideos>;

/** Calls `onVisible` when the element scrolls into view (and does nothing where the browser cannot tell). */
function useOnVisible(onVisible: () => void, enabled: boolean) {
  const target = useRef<HTMLDivElement | null>(null);
  const callback = useRef(onVisible);
  callback.current = onVisible;
  useEffect(() => {
    const el = target.current;
    if (!enabled || !el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && callback.current(), { rootMargin: '600px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);
  return target;
}

/** A paged list of videos as a grid, with its loading, error, empty and "load more" states. */
export function PagedVideoGrid({ list, emptyText }: { list: PagedList; emptyText: string }) {
  const sentinel = useOnVisible(list.loadMore, list.hasMore && !list.loadingMore && !list.moreError);

  if (list.status === 'loading' && list.videos.length === 0) {
    return (
      <div className="grid grid-cols-3 gap-0.5 sm:grid-cols-4 lg:grid-cols-5" aria-busy="true" aria-label="Loading videos">
        {Array.from({ length: 10 }, (_, i) => (
          <div key={i} className="aspect-[3/4] animate-pulse bg-neutral-900" />
        ))}
      </div>
    );
  }
  if (list.status === 'error' && list.videos.length === 0) {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-20 text-center">
        <p className="text-lg font-semibold">Could not load videos</p>
        {list.error && <p className="max-w-sm text-sm text-white/60">{list.error}</p>}
        <button type="button" onClick={list.retry} className="rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold hover:bg-white/20">
          Try again
        </button>
      </div>
    );
  }
  if (list.videos.length === 0) return <p className="py-20 text-center text-sm text-white/50">{emptyText}</p>;

  return (
    <>
      <VideoGrid videos={list.videos} />
      <div ref={sentinel} className="flex justify-center py-6">
        {list.moreError ? (
          <button type="button" onClick={list.loadMore} className="rounded-full bg-white/10 px-4 py-2 text-sm hover:bg-white/20">
            {list.moreError} Tap to retry.
          </button>
        ) : list.hasMore ? (
          <button type="button" onClick={list.loadMore} disabled={list.loadingMore} className="rounded-full bg-white/10 px-4 py-2 text-sm hover:bg-white/20 disabled:opacity-60">
            {list.loadingMore ? 'Loading…' : 'Load more'}
          </button>
        ) : null}
      </div>
    </>
  );
}
