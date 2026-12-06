import { useEffect } from 'react';
import type { Video } from '../../../lib/types';
import { media } from './helpers';

/**
 * Warms up the video that comes next (its first bytes and its poster) so moving on starts quickly.
 * Skipped when the browser is in data-saver mode; whatever is still loading is cancelled when the video changes.
 */
export function usePreloadNext(next: Video | undefined) {
  const id = next?.id;
  const src = media(next?.url);
  const poster = media(next?.poster);

  useEffect(() => {
    if (!id || !src) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData) return;

    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    probe.src = src;
    let image: HTMLImageElement | undefined;
    if (poster) {
      image = new Image();
      image.decoding = 'async';
      image.src = poster;
    }
    return () => {
      try {
        probe.removeAttribute('src');
        probe.load(); // cancels the download in progress
      } catch {
        /* nothing to cancel */
      }
      if (image) image.src = '';
    };
  }, [id, src, poster]);
}
