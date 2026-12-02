import { useCallback, useEffect, useRef, useState } from 'react';
import { errMsg } from '../utils';

/**
 * Loads data for one video, once, when its panel is on screen. Used by the Comments and "You may like" panels,
 * which both need: load when active, skip a reload for the same video, show an error with "Try again", and ignore
 * answers that arrive after the video changed.
 */
export function useScopedLoad<T>(scopeId: string, active: boolean, load: () => Promise<T>, failureMessage: string) {
  const [data, setData] = useState<{ id: string; value: T } | null>(null);
  const [failure, setFailure] = useState<{ id: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const failureRef = useRef(failureMessage);
  failureRef.current = failureMessage;

  useEffect(() => {
    if (!active || (data && data.id === scopeId && attempt === 0)) return;
    let cancelled = false;
    setFailure(null);
    loadRef
      .current()
      .then((value) => {
        if (!cancelled) {
          setData({ id: scopeId, value });
          setAttempt(0);
        }
      })
      .catch((e) => {
        if (!cancelled) setFailure({ id: scopeId, message: errMsg(e, failureRef.current) });
      });
    return () => {
      cancelled = true;
    };
    // `data` is read only to skip a reload for the same video.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeId, active, attempt]);

  /** Edits the loaded value (only while it still belongs to this scope). */
  const update = useCallback(
    (fn: (value: T) => T) => setData((d) => (d && d.id === scopeId ? { ...d, value: fn(d.value) } : d)),
    [scopeId]
  );

  return {
    value: data && data.id === scopeId ? data.value : null,
    error: failure && failure.id === scopeId ? failure.message : null,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
    update,
  };
}
