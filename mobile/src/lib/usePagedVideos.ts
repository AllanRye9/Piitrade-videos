import { useCallback, useEffect, useRef, useState } from 'react';
import type { Video } from '../types';
import { errorMessage } from './errors';

export interface VideoPage {
  videos: Video[];
  /** Pass back to get the next page; null/absent when this was the last. */
  nextCursor?: string | null;
}

export type ListStatus = 'loading' | 'ready' | 'error';

/** `base` followed by the videos in `more` it does not already contain. */
function merge(base: Video[], more: Video[]): Video[] {
  const seen = new Set(base.map((v) => v.id));
  const out = base.slice();
  for (const v of more) {
    if (!seen.has(v.id)) {
      seen.add(v.id);
      out.push(v);
    }
  }
  return out;
}

/**
 * A list of videos that loads page by page: first load, pull-to-refresh, "load more" at the end, and changes to one
 * video (a like) or the removal of one.
 *
 *  - `key` names the list; when it changes the list starts again from scratch.
 *  - A refresh keeps the old videos on screen until the new ones arrive, and if it fails they stay.
 *  - Only one "load more" runs at a time, a failed one is retried the next time the end is reached, and a page that
 *    adds nothing new ends the list (a server that repeats a cursor can never cause an endless loop).
 *  - An answer that arrives after the list was refreshed or left is ignored.
 */
export function usePagedVideos(fetchPage: (cursor: string | null) => Promise<VideoPage>, key: string) {
  const [videos, setVideos] = useState<Video[]>([]);
  const [status, setStatus] = useState<ListStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const videosRef = useRef(videos);
  videosRef.current = videos;
  const token = useRef(0);
  const cursor = useRef<string | null>(null);
  const busyMore = useRef(false);

  const load = useCallback(async (mode: 'initial' | 'refresh') => {
    const mine = ++token.current;
    busyMore.current = false;
    setLoadingMore(false);
    setMoreError(null);
    setRefreshError(null);
    if (mode === 'initial') {
      cursor.current = null;
      videosRef.current = [];
      setVideos([]);
      setHasMore(false);
      setError(null);
      setStatus('loading');
    } else {
      setRefreshing(true);
    }
    try {
      let page: VideoPage;
      try {
        page = await fetchRef.current(null);
      } catch (first) {
        // A cold server or a dropped connection often clears at once: try one more time before showing an error.
        if (mine !== token.current) return;
        await new Promise((r) => setTimeout(r, 700));
        if (mine !== token.current) return;
        try {
          page = await fetchRef.current(null);
        } catch {
          throw first;
        }
      }
      if (mine !== token.current) return;
      cursor.current = page.nextCursor ?? null;
      setVideos(merge([], page.videos));
      setHasMore(cursor.current !== null);
      setError(null);
      setStatus('ready');
    } catch (e) {
      if (mine !== token.current) return;
      if (mode === 'refresh' && videosRef.current.length > 0) {
        setRefreshError(errorMessage(e, 'Could not refresh.'));
      } else {
        setError(errorMessage(e, 'Could not load videos.'));
        setStatus('error');
      }
    } finally {
      if (mine === token.current) setRefreshing(false);
    }
  }, []);

  const loadMore = useCallback(async () => {
    const at = cursor.current;
    if (!at || busyMore.current) return;
    busyMore.current = true;
    const mine = token.current;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchRef.current(at);
      if (mine !== token.current) return;
      const merged = merge(videosRef.current, page.videos);
      const added = merged.length - videosRef.current.length;
      cursor.current = added > 0 ? (page.nextCursor ?? null) : null;
      setVideos(merged);
      setHasMore(cursor.current !== null);
    } catch (e) {
      if (mine === token.current) setMoreError(errorMessage(e, 'Could not load more.'));
    } finally {
      if (mine === token.current) {
        busyMore.current = false;
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    void load('initial');
    return () => {
      token.current += 1; // anything still in flight is ignored
    };
  }, [key, load]);

  const patch = useCallback((id: string, changes: Partial<Video>) => setVideos((list) => list.map((v) => (v.id === id ? { ...v, ...changes } : v))), []);
  const remove = useCallback((id: string) => setVideos((list) => list.filter((v) => v.id !== id)), []);
  const refresh = useCallback(() => load('refresh'), [load]);
  const retry = useCallback(() => load('initial'), [load]);

  return { videos, status, error, refreshing, refreshError, loadingMore, moreError, hasMore, loadMore, refresh, retry, patch, remove };
}
