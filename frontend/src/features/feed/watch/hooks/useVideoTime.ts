import { useEffect, useRef, useState } from 'react';
import type { NodeRef } from '../types';

type VideoRef = NodeRef<HTMLVideoElement>;

/**
 * Playback position is read straight from the <video> element by the small components that show it (progress bar,
 * timed product tags). The page itself no longer re-renders four times a second while a video plays, which is
 * what kept the comments list and the "You may like" grid busy and made scrolling and taps feel heavy.
 */
function useTimeUpdate(el: VideoRef, videoId: string, onTime: (node: HTMLVideoElement) => void) {
  const handler = useRef(onTime);
  handler.current = onTime;
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const listener = () => handler.current(node);
    node.addEventListener('timeupdate', listener);
    return () => node.removeEventListener('timeupdate', listener);
  }, [el, videoId]);
}

/** 0–1 through the current video. */
export function useVideoProgress(el: VideoRef, videoId: string): number {
  const [progress, setProgress] = useState(0);
  useEffect(() => setProgress(0), [videoId]);
  useTimeUpdate(el, videoId, (node) => {
    if (Number.isFinite(node.duration) && node.duration > 0) setProgress(node.currentTime / node.duration);
  });
  return progress;
}

/** Current time in ms, changing state only every `stepMs` so a render is not triggered by every tiny step. */
export function useVideoMs(el: VideoRef, videoId: string, stepMs = 250): number {
  const [ms, setMs] = useState(0);
  useEffect(() => setMs(0), [videoId]);
  useTimeUpdate(el, videoId, (node) => {
    const now = Math.floor(node.currentTime * 1000);
    setMs((prev) => (Math.abs(prev - now) >= stepMs ? now : prev));
  });
  return ms;
}
