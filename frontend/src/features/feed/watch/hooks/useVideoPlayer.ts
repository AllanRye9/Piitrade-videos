import { useCallback, useEffect, useRef, useState } from 'react';

/** Play / pause / mute state for the <video> on screen. A new video always starts from a clean state. */
export function useVideoPlayer(videoId: string | undefined) {
  const videoEl = useRef<HTMLVideoElement | null>(null);
  const [muted, setMuted] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [playFailed, setPlayFailed] = useState(false);

  useEffect(() => {
    setPlaying(false);
    setPlayFailed(false);
  }, [videoId]);

  useEffect(() => {
    if (videoEl.current) videoEl.current.muted = muted;
  }, [muted, videoId]);

  const tryPlay = useCallback(() => {
    const el = videoEl.current;
    if (!el) return;
    try {
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => setPlaying(false));
    } catch {
      setPlaying(false);
    }
  }, []);

  const togglePlay = useCallback(() => {
    const el = videoEl.current;
    if (!el) return;
    if (el.paused) tryPlay();
    else el.pause();
  }, [tryPlay]);

  const toggleMute = useCallback(() => setMuted((m) => !m), []);

  /** "Try again" after a playback error. */
  const reload = useCallback(() => {
    setPlayFailed(false);
    videoEl.current?.load();
    tryPlay();
  }, [tryPlay]);

  return { videoEl, muted, playing, playFailed, setPlaying, setPlayFailed, tryPlay, togglePlay, toggleMute, reload };
}

export type VideoPlayer = ReturnType<typeof useVideoPlayer>;
