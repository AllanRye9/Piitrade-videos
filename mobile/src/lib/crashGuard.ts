/**
 * Last line of defence against a hard crash.
 *
 * React error boundaries (components/ErrorBoundary.tsx) catch errors thrown while a screen renders. They do NOT
 * catch an error thrown inside an event handler (a tap on Search, Trending, New videos…) or a timer: React
 * Native reports those as fatal and a release build closes. This installs a global handler that, in a release
 * build, logs such an error and tells the person instead of closing the app. In development the original
 * handler still runs, so the red error screen (and the real stack trace) is unchanged.
 */

type Handler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler?: () => Handler;
  setGlobalHandler?: (h: Handler) => void;
}

const MIN_GAP_MS = 5000;

export function installCrashGuard(notify: (message: string) => void, isDev: boolean = typeof __DEV__ !== 'undefined' && __DEV__): () => void {
  const utils = (globalThis as unknown as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils || typeof utils.getGlobalHandler !== 'function' || typeof utils.setGlobalHandler !== 'function') return () => {};
  const previous = utils.getGlobalHandler();
  let lastShown = 0;
  const guard: Handler = (error, isFatal) => {
    console.error('[crashGuard]', error);
    if (isDev) {
      previous(error, isFatal);
      return;
    }
    const now = Date.now();
    if (now - lastShown < MIN_GAP_MS) return;
    lastShown = now;
    try {
      notify('Something went wrong. Please try again.');
    } catch {
      /* never let the guard itself throw */
    }
  };
  utils.setGlobalHandler(guard);
  return () => {
    if (utils.getGlobalHandler?.() === guard) utils.setGlobalHandler?.(previous);
  };
}
