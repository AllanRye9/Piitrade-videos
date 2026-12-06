import { useCallback, useEffect, useRef, useState } from 'react';

/** A short message ("Link copied") that clears itself after a couple of seconds. */
export function useNotice() {
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setNotice(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), 2400);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { notice, notify };
}
