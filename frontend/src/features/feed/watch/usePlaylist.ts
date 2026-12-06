import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../lib/api';
import { errorMessage } from '../../../lib/errors';
import type { Video } from '../../../lib/types';
import { mergeVideos } from './helpers';

export type PlaylistStatus = 'loading' | 'ready' | 'empty' | 'error';

/**
 * The videos the page steps through: the latest feed, with the requested video (if any) first.
 * More are fetched as the end comes near. Anything still in flight when the page goes away is ignored.
 */
export function usePlaylist(videoId: string | undefined, notify: (message: string) => void) {
  const [list, setList] = useState<Video[]>([]);
  const [index, setIndex] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<PlaylistStatus>('loading');
  const [error, setError] = useState<string | null>(null);

  const listRef = useRef(list);
  listRef.current = list;
  const indexRef = useRef(index);
  indexRef.current = index;
  const cursorRef = useRef(cursor);
  cursorRef.current = cursor;
  const loadToken = useRef(0);
  const loadingMore = useRef(false);

  useEffect(
    () => () => {
      loadToken.current += 1; // ignore anything still in flight
    },
    []
  );

  const load = useCallback(async () => {
    const token = ++loadToken.current;
    setStatus('loading');
    setError(null);
    try {
      const [feed, first] = await Promise.all([
        api.listVideos(),
        videoId ? api.getVideo(videoId).then((r) => r.video).catch(() => null) : Promise.resolve(null),
      ]);
      if (token !== loadToken.current) return;
      const merged = first ? mergeVideos([first], feed.videos) : feed.videos;
      setList(merged);
      setIndex(0);
      setCursor(feed.nextCursor);
      setStatus(merged.length > 0 ? 'ready' : 'empty');
      if (videoId && !first && merged.length > 0) notify('That video is no longer available.');
    } catch (e) {
      if (token !== loadToken.current) return;
      setError(errorMessage(e, 'Could not load videos.'));
      setStatus('error');
    }
  }, [videoId, notify]);

  useEffect(() => {
    // Moving to a video that is already in the list (the address bar followed a swipe) must not reload everything.
    const existing = videoId ? listRef.current.findIndex((v) => v.id === videoId) : -1;
    if (existing >= 0) {
      setIndex(existing);
      return;
    }
    void load();
  }, [load, videoId]);

  const loadMore = useCallback(async () => {
    const cur = cursorRef.current;
    if (!cur || loadingMore.current) return;
    loadingMore.current = true;
    try {
      const r = await api.listVideos(cur);
      setList((l) => mergeVideos(l, r.videos));
      setCursor(r.nextCursor);
    } catch {
      /* the next move tries again */
    } finally {
      loadingMore.current = false;
    }
  }, []);

  /** Moves `delta` videos (clamped to the list), fetching more when the end is near. */
  const go = useCallback(
    (delta: number) => {
      const l = listRef.current;
      if (l.length === 0) return;
      const next = Math.min(Math.max(indexRef.current + delta, 0), l.length - 1);
      setIndex(next);
      if (next >= l.length - 3) void loadMore();
    },
    [loadMore]
  );

  /** Plays `v` next: jumps to it when it is already in the list, otherwise inserts it after the current video. */
  const select = useCallback((v: Video) => {
    const existing = listRef.current.findIndex((x) => x.id === v.id);
    if (existing >= 0) {
      setIndex(existing);
    } else {
      const at = indexRef.current + 1;
      setList((l) => [...l.slice(0, at), v, ...l.slice(at)]);
      setIndex(at);
    }
  }, []);

  const patch = useCallback((id: string, p: Partial<Video>) => setList((l) => l.map((v) => (v.id === id ? { ...v, ...p } : v))), []);

  return { list, index, video: list[index] as Video | undefined, hasMore: cursor !== null, status, error, load, go, select, patch };
}
