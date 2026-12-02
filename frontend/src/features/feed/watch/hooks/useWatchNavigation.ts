import { useEffect, useRef } from 'react';
import type { NodeRef } from '../types';
import { isTyping } from '../utils';

const WHEEL_MIN_DELTA = 30;
const WHEEL_COOLDOWN_MS = 700; // one step per scroll gesture, even with a trackpad's momentum
const SWIPE_MIN_PX = 60;
const DESKTOP_QUERY = '(min-width: 1024px)';

/**
 * How a person moves between videos:
 *  - keyboard: Down/J next, Up/K previous, M mute
 *  - mouse wheel / trackpad over the video (desktop layout)
 *  - swipe up / down on the video (touch)
 */
export function useWatchNavigation(stage: NodeRef<HTMLElement>, go: (delta: number) => void, toggleMute: () => void) {
  const goRef = useRef(go);
  goRef.current = go;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        goRef.current(1);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        goRef.current(-1);
      } else if (e.key === 'm') {
        toggleMute();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggleMute]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;

    let lastWheel = 0;
    const onWheel = (e: WheelEvent) => {
      if (!window.matchMedia(DESKTOP_QUERY).matches) return; // on small screens the page scrolls normally
      if (Math.abs(e.deltaY) < WHEEL_MIN_DELTA || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastWheel < WHEEL_COOLDOWN_MS) return;
      lastWheel = now;
      goRef.current(e.deltaY > 0 ? 1 : -1);
    };

    let startX = 0;
    let startY = 0;
    let tracking = false;
    const onTouchStart = (e: TouchEvent) => {
      tracking = e.touches.length === 1;
      if (tracking) {
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      }
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!tracking) return;
      tracking = false;
      const t = e.changedTouches[0];
      if (!t) return;
      const dy = startY - t.clientY;
      const dx = startX - t.clientX;
      if (Math.abs(dy) >= SWIPE_MIN_PX && Math.abs(dy) > Math.abs(dx) * 1.5) goRef.current(dy > 0 ? 1 : -1);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchend', onTouchEnd);
    };
  }, [stage]);
}
