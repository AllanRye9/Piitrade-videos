import { ShoppingBag } from 'lucide-react';
import type { Video, VideoProduct } from '../../../lib/types';
import { useVideoMs } from './hooks/useVideoTime';
import type { NodeRef } from './types';

const MAX_TAGS = 3;

/** Product tags pinned to the part of the video currently playing. */
export default function ProductTags({ video, videoEl, onOpen }: { video: Video; videoEl: NodeRef<HTMLVideoElement>; onOpen: (p: VideoProduct) => void }) {
  const ms = useVideoMs(videoEl, video.id);
  const active = (video.products ?? []).filter((p) => p.startMs <= ms && (p.endMs === null || ms < p.endMs));
  if (active.length === 0) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-2 pointer-events-auto">
      {active.slice(0, MAX_TAGS).map((p) => (
        <button key={p.id} type="button" onClick={() => onOpen(p)} className="max-w-full flex items-center gap-1.5 rounded-full bg-white/90 text-black pl-2.5 pr-3 py-1.5 text-xs font-bold hover:bg-white">
          <ShoppingBag size={14} className="shrink-0" />
          <span className="truncate">{p.title || `Shop on ${p.site}`}</span>
        </button>
      ))}
    </div>
  );
}
