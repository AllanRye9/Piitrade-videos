import { memo, useCallback, useState } from 'react';
import type { MouseEvent } from 'react';
import { Heart, MoreVertical, Play } from 'lucide-react';
import { api } from '../../../lib/api';
import { compactCount, shortDate } from '../../../lib/format';
import type { Video } from '../../../lib/types';
import { copyLink, creatorName, media, mergeVideos, shareUrl, videoTitle } from './helpers';
import { useVideoData } from './useVideoData';

const MAX_SUGGESTIONS = 30;
const ENOUGH_BEFORE_TRENDING = 8;

/** Videos that share a hashtag with `video`, then more from the same creator, topped up with what is trending. */
async function loadRelated(video: Video): Promise<Video[]> {
  const none: Video[] = [];
  const batches = await Promise.all([
    ...video.hashtags.slice(0, 2).map((tag) => api.getHashtagVideos(tag).then((r) => r.videos).catch(() => none)),
    video.uploader ? api.getAccount(video.uploader.handle).then((r) => r.videos).catch(() => none) : Promise.resolve(none),
  ]);
  let pool = mergeVideos([], batches.flat()).filter((v) => v.id !== video.id);
  if (pool.length < ENOUGH_BEFORE_TRENDING) {
    const trending = await api.getTrendingVideos().then((r) => r.videos).catch(() => none);
    pool = mergeVideos(pool, trending).filter((v) => v.id !== video.id);
  }
  return pool.slice(0, MAX_SUGGESTIONS);
}

function Poster({ video, className }: { video: Video; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = media(video.poster);
  if (!src || failed) {
    return (
      <div className={`${className ?? ''} aspect-[9/16] bg-gradient-to-b from-neutral-800 to-neutral-900 flex items-center justify-center`}>
        <Play size={28} className="text-white/40" />
      </div>
    );
  }
  return <img src={src} alt="" loading="lazy" decoding="async" onError={() => setFailed(true)} className={`${className ?? ''} w-full h-auto block`} />;
}

const RelatedCard = memo(function RelatedCard({ video, onPick, onCopy }: { video: Video; onPick: (v: Video) => void; onCopy: (e: MouseEvent, v: Video) => void }) {
  const date = shortDate(video.createdAt);
  return (
    <li className="mb-6 break-inside-avoid">
      <div
        role="button"
        tabIndex={0}
        onClick={() => onPick(video)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPick(video);
          }
        }}
        className="cursor-pointer group text-left"
      >
        <div className="rounded-lg overflow-hidden bg-neutral-900 min-h-24">
          <Poster video={video} className="group-hover:opacity-90 transition-opacity" />
        </div>
        <div className="mt-2 flex items-start gap-1">
          <p className="flex-1 text-[15px] font-semibold leading-snug break-words" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {videoTitle(video)}
          </p>
          <button type="button" onClick={(e) => onCopy(e, video)} aria-label="Copy link" className="shrink-0 -mr-1 p-1 text-white/70 hover:text-white">
            <MoreVertical size={16} />
          </button>
        </div>
        <p className="mt-1 text-sm text-white/60 truncate">{creatorName(video)}</p>
        <p className="mt-0.5 flex items-center gap-1.5 text-sm text-white/60">
          <Heart size={14} /> {compactCount(video.likes)}
          {date && <span>· {date}</span>}
        </p>
      </div>
    </li>
  );
});

/** The "You may like" tab: a grid of related videos; picking one plays it. */
export default function RelatedPanel({ video, active, onPick, onNotify }: { video: Video; active: boolean; onPick: (v: Video) => void; onNotify: (message: string) => void }) {
  const { value: videos, error, retry } = useVideoData(video.id, active, () => loadRelated(video), 'Could not load suggestions.');

  const copy = useCallback(
    async (e: MouseEvent, v: Video) => {
      e.stopPropagation();
      onNotify((await copyLink(shareUrl(v))) ? 'Link copied' : 'Could not copy the link');
    },
    [onNotify]
  );

  if (error && !videos) {
    return (
      <div className="py-16 text-center text-sm text-white/60">
        <p>{error}</p>
        <button type="button" onClick={retry} className="mt-3 px-4 py-2 rounded-full bg-white/10 hover:bg-white/20 text-white font-semibold">
          Try again
        </button>
      </div>
    );
  }
  if (!videos) {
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
  if (videos.length === 0) return <p className="py-16 text-center text-sm text-white/50">No suggestions yet. Check back soon.</p>;

  return (
    <ul className="columns-2 gap-4">
      {videos.map((v) => (
        <RelatedCard key={v.id} video={v} onPick={onPick} onCopy={copy} />
      ))}
    </ul>
  );
}
