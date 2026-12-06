import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

/**
 * Runs `task` now and then every `intervalMs`, but only while `enabled` and the app is on screen.
 * Nothing runs in the background; coming back runs `task` straight away and restarts the timer.
 */
export function usePollWhileForeground(task: () => void, intervalMs: number, enabled: boolean) {
  const taskRef = useRef(task);
  taskRef.current = task;

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const run = () => taskRef.current();
    const start = () => {
      if (timer) return;
      run();
      timer = setInterval(run, intervalMs);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
    };
    if (AppState.currentState !== 'background') start();
    const subscription = AppState.addEventListener('change', (state) => (state === 'background' ? stop() : start()));
    return () => {
      stop();
      subscription.remove();
    };
  }, [enabled, intervalMs]);
}
