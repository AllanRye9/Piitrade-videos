import { media } from './format';
import type { Video } from '../../../lib/types';

/** Whether the browser asked to save data (then nothing is fetched ahead of time). */
const saveData = (): boolean => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

/**
 * Warms the cache with the next video (and its cover) while the current one plays, so swiping on starts
 * instantly instead of showing a spinner. Hidden, muted, never played.
 */
export default function NextPreload({ video }: { video: Video | undefined }) {
  if (!video || saveData()) return null;
  return <video key={video.id} src={media(video.url)} poster={media(video.poster)} preload="auto" muted playsInline hidden aria-hidden="true" tabIndex={-1} />;
}
