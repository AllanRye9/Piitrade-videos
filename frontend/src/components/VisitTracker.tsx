import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { trackPageview } from '../lib/visitTracking';

/** Reports each page the visitor opens (see lib/visitTracking.ts). Renders nothing. */
export default function VisitTracker() {
  const { pathname } = useLocation();
  useEffect(() => {
    void trackPageview(pathname);
  }, [pathname]);
  return null;
}
