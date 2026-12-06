import { useEffect } from 'react';
import { isTyping } from './helpers';

/** Keyboard: Down/J next video, Up/K previous video, M mute. Ignored while typing or with a modifier key held. */
export function useWatchShortcuts(go: (delta: number) => void, toggleMute: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        go(1);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        go(-1);
      } else if (e.key === 'm') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, toggleMute]);
}
