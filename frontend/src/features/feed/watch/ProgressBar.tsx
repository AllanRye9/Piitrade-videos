import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import type { NodeRef } from './types';
import { useVideoProgress } from './hooks/useVideoTime';

const KEY_SEEK_SECONDS = 5;

/** Thin seek bar along the bottom of the video. Owns its own progress state so the page does not re-render with it. */
export default function ProgressBar({ videoEl, videoId }: { videoEl: NodeRef<HTMLVideoElement>; videoId: string }) {
  const progress = useVideoProgress(videoEl, videoId);

  const seek = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = videoEl.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    el.currentTime = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * el.duration;
  };

  const seekByKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const el = videoEl.current;
    if (!el || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    el.currentTime = Math.max(0, el.currentTime + (e.key === 'ArrowRight' ? KEY_SEEK_SECONDS : -KEY_SEEK_SECONDS));
  };

  return (
    <div role="slider" aria-label="Seek" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} tabIndex={0} onKeyDown={seekByKey} onClick={seek} className="absolute inset-x-0 bottom-0 h-2 cursor-pointer group">
      <div className="absolute inset-x-0 bottom-0 h-0.5 group-hover:h-1.5 bg-white/25 transition-all">
        <div className="h-full bg-white" style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 1000) / 10}%` }} />
      </div>
    </div>
  );
}
