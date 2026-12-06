import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { ShoppingBag } from 'lucide-react';
import type { VideoProduct } from '../../../lib/types';

const MAX_CHIPS = 3;

/** The products tagged for this moment of the video (a missing end time means "until the video ends"). */
const activeAt = (products: VideoProduct[], ms: number): VideoProduct[] =>
  products.filter((p) => p.startMs <= ms && (p.endMs === null || ms < p.endMs)).slice(0, MAX_CHIPS);

/**
 * Shopping tags shown over the video while their moment is playing. Re-renders only when the set of tags on screen
 * changes, not on every tick of the video. Render it with `key={video.id}`.
 */
export default function ProductChips({ videoRef, products, onOpen }: { videoRef: RefObject<HTMLVideoElement | null>; products: VideoProduct[]; onOpen: (p: VideoProduct) => void }) {
  const [active, setActive] = useState(() => activeAt(products, 0));

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const update = () => {
      const next = activeAt(products, Math.floor(el.currentTime * 1000));
      setActive((prev) => (prev.length === next.length && prev.every((p, i) => p.id === next[i].id) ? prev : next));
    };
    el.addEventListener('timeupdate', update);
    return () => el.removeEventListener('timeupdate', update);
  }, [videoRef, products]);

  if (active.length === 0) return null;
  return (
    <div className="mb-3 flex flex-wrap gap-2 pointer-events-auto">
      {active.map((p) => (
        <button key={p.id} type="button" onClick={() => onOpen(p)} className="max-w-full flex items-center gap-1.5 rounded-full bg-white/90 text-black pl-2.5 pr-3 py-1.5 text-xs font-bold hover:bg-white">
          <ShoppingBag size={14} className="shrink-0" />
          <span className="truncate">{p.title || `Shop on ${p.site}`}</span>
        </button>
      ))}
    </div>
  );
}
