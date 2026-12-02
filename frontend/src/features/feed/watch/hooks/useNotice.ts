import { useCallback, useEffect, useRef, useState } from 'react';

const NOTICE_MS = 2400;

/** A short message ("Link copied") shown for a moment at the bottom of the page. */
export function useNotice() {
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setNotice(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(null), NOTICE_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { notice, notify };
}
