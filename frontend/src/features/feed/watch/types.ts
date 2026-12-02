import type { Video } from '../../../lib/types';

export interface WatchPageProps {
  /** Video to open first (e.g. from /v/:id). Without it the page opens on the latest feed. */
  videoId?: string;
  onOpenAccount?: (handle: string) => void;
  /** When given, hashtags become buttons; otherwise they are plain text. */
  onOpenTag?: (tag: string) => void;
  /** Called whenever the video on screen changes (to keep the address bar in step). */
  onVideoChange?: (video: Video) => void;
  onClose?: () => void;
}

export type Tab = 'comments' | 'related';
export type Status = 'loading' | 'ready' | 'empty' | 'error';

/** A ref to a DOM node; written as a plain shape so it type-checks with both React 18 and 19 typings. */
export type NodeRef<T> = { current: T | null };
