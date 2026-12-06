import { useEffect, useState } from 'react';
import type { KeyboardEvent, MouseEvent, RefObject } from 'react';

/**
 * The thin seek bar along the bottom of the video. It listens to the video itself, so the page around it does not
 * re-render as the video plays. Render it with `key={video.id}` so it starts again for each video.
 */
export default function ProgressBar({ videoRef }: { videoRef: RefObject<HTMLVideoElement | null> }) {
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const update = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) setProgress(el.currentTime / el.duration);
    };
    el.addEventListener('timeupdate', update);
    return () => el.removeEventListener('timeupdate', update);
  }, [videoRef]);

  const seek = (e: MouseEvent<HTMLDivElement>) => {
    const el = videoRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    el.currentTime = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * el.duration;
  };

  const seekByKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const el = videoRef.current;
    if (!el || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    el.currentTime = Math.max(0, el.currentTime + (e.key === 'ArrowRight' ? 5 : -5));
  };

  return (
    <div role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} tabIndex={0} onKeyDown={seekByKey} onClick={seek} className="absolute inset-x-0 bottom-0 h-2 cursor-pointer group">
      <div className="absolute inset-x-0 bottom-0 h-0.5 group-hover:h-1.5 bg-white/25 transition-all">
        <div className="h-full bg-white transition-[width] duration-300 ease-linear" style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 1000) / 10}%` }} />
      </div>
    </div>
  );
}
