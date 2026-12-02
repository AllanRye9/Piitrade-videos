import { useState } from 'react';
import { Play } from 'lucide-react';
import type { Video } from '../../../lib/types';
import { media } from './format';

/** A video's cover image, with a plain placeholder when it is missing or fails to load. */
export default function Poster({ video, className }: { video: Video; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = media(video.poster);
  if (!src || failed) {
    return (
      <div className={`${className ?? ''} aspect-[9/16] bg-gradient-to-b from-neutral-800 to-neutral-900 flex items-center justify-center`}>
        <Play size={28} className="text-white/40" />
      </div>
    );
  }
  return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className={`${className ?? ''} w-full h-auto block`} />;
}
