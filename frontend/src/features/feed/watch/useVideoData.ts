import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '../../../lib/errors';

/**
 * Loads something that belongs to one video (its comments, its suggestions) for a side-panel tab.
 *
 *  - nothing is fetched until the tab is `active`, and a video is only loaded once;
 *  - results and errors are tied to the video they were loaded for, so after switching videos the previous
 *    video's data is never shown (`value` and `error` are null until the new one arrives);
 *  - an answer for a video that is no longer on screen is ignored;
 *  - `retry` loads again after a failure, `update` edits the loaded value in place (a new comment, a like).
 */
export function useVideoData<T>(videoId: string, active: boolean, load: () => Promise<T>, failureMessage: string) {
  const [data, setData] = useState<{ id: string; value: T } | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!active || (data && data.id === videoId && attempt === 0)) return;
    let cancelled = false;
    setFailure(null);
    (async () => {
      try {
        const value = await loadRef.current();
        if (!cancelled) {
          setData({ id: videoId, value });
          setAttempt(0);
        }
      } catch (e) {
        if (!cancelled) setFailure({ id: videoId, message: errorMessage(e, failureMessage) });
      }
    })();
    return () => {
      cancelled = true;
    };
    // `data` is read only to skip a reload for a video that is already loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, active, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const update = useCallback((fn: (value: T) => T) => setData((d) => (d && d.id === videoId ? { ...d, value: fn(d.value) } : d)), [videoId]);

  return {
    value: data && data.id === videoId ? data.value : null,
    error: failure && failure.id === videoId ? failure.message : null,
    retry,
    update,
  };
}
