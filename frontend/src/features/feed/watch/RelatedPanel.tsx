import { memo, useCallback } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Heart, MoreVertical } from 'lucide-react';
import { api } from '../../../lib/api';
import type { Video } from '../../../lib/types';
import { compact, creatorName, shareUrl, shortDate, videoTitle } from './format';
import { useScopedLoad } from './hooks/useScopedLoad';
import Poster from './Poster';
import RetryMessage from './RetryMessage';
import { copyLink, mergeVideos } from './utils';

const MIN_POOL = 8;
const MAX_SUGGESTIONS = 30;

function Skeleton() {
  return (
    <div className="columns-2 gap-4" aria-busy="true" aria-label="Loading suggestions">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="mb-6 break-inside-avoid">
          <div className={`rounded-lg bg-neutral-900 animate-pulse ${i % 2 ? 'aspect-[3/4]' : 'aspect-[9/16]'}`} />
          <div className="mt-2 h-4 w-4/5 rounded bg-neutral-900 animate-pulse" />
          <div className="mt-2 h-3 w-1/2 rounded bg-neutral-900 animate-pulse" />
        </div>
      ))}
    </div>
  );
}

const RelatedCard = memo(function RelatedCard({ video: v, onPick, onNotify }: { video: Video; onPick: (v: Video) => void; onNotify: (message: string) => void }) {
  const copy = async (e: ReactMouseEvent) => {
    e.stopPropagation();
    onNotify((await copyLink(shareUrl(v))) ? 'Link copied' : 'Could not copy the link');
  };
  const date = shortDate(v.createdAt);
  return (
    <li className="mb-6 break-inside-avoid">
      <div
        role="button"
        tabIndex={0}
        onClick={() => onPick(v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPick(v);
          }
        }}
        className="cursor-pointer group text-left"
      >
        <div className="rounded-lg overflow-hidden bg-neutral-900 min-h-24">
          <Poster video={v} className="group-hover:opacity-90 transition-opacity" />
        </div>
        <div className="mt-2 flex items-start gap-1">
          <p className="flex-1 text-[15px] font-semibold leading-snug break-words" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {videoTitle(v)}
          </p>
          <button type="button" onClick={copy} aria-label="Copy link" className="shrink-0 -mr-1 p-1 text-white/70 hover:text-white">
            <MoreVertical size={16} />
          </button>
        </div>
        <p className="mt-1 text-sm text-white/60 truncate">{creatorName(v)}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-white/60">
          <Heart size={14} /> {compact(v.likes)}
          {date && <span>· {date}</span>}
        </p>
      </div>
    </li>
  );
});

interface Props {
  videoId: string;
  hashtags: string[];
  uploaderHandle: string | undefined;
  active: boolean;
  onPick: (v: Video) => void;
  onNotify: (message: string) => void;
}

/** "You may like": videos with the same hashtags or creator, topped up with Trending when there are too few. */
function RelatedPanel({ videoId, hashtags, uploaderHandle, active, onPick, onNotify }: Props) {
  const load = useCallback(async () => {
    const none: Video[] = [];
    const batches = await Promise.all([
      ...hashtags.slice(0, 2).map((t) => api.getHashtagVideos(t).then((r) => r.videos).catch(() => none)),
      uploaderHandle ? api.getAccount(uploaderHandle).then((r) => r.videos).catch(() => none) : Promise.resolve(none),
    ]);
    let pool = mergeVideos([], batches.flat()).filter((v) => v.id !== videoId);
    if (pool.length < MIN_POOL) {
      const trending = await api.getTrendingVideos().then((r) => r.videos).catch(() => none);
      pool = mergeVideos(pool, trending).filter((v) => v.id !== videoId);
    }
    return pool.slice(0, MAX_SUGGESTIONS);
  }, [videoId, hashtags, uploaderHandle]);

  const { value: videos, error, retry } = useScopedLoad(videoId, active, load, 'Could not load suggestions.');

  if (error && !videos) return <RetryMessage message={error} onRetry={retry} />;
  if (!videos) return <Skeleton />;
  if (videos.length === 0) return <p className="py-16 text-center text-sm text-white/50">No suggestions yet. Check back soon.</p>;

  return (
    <ul className="columns-2 gap-4">
      {videos.map((v) => (
        <RelatedCard key={v.id} video={v} onPick={onPick} onNotify={onNotify} />
      ))}
    </ul>
  );
}

export default memo(RelatedPanel);
