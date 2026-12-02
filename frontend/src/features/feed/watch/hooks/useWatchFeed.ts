import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../../lib/api';
import type { Video } from '../../../../lib/types';
import type { Status } from '../types';
import { errMsg, mergeVideos } from '../utils';

const LOAD_MORE_AHEAD = 3;

/** The list of videos on the watch page: first load, paging, moving between videos and in-place edits (likes…). */
export function useWatchFeed({ videoId, notify }: { videoId?: string; notify: (message: string) => void }) {
  const [list, setList] = useState<Video[]>([]);
  const [index, setIndex] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>('loading');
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
      setError(errMsg(e, 'Could not load videos.'));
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

  /** Moves `delta` videos (clamped to the list) and fetches the next page when the end is near. */
  const go = useCallback(
    (delta: number) => {
      const l = listRef.current;
      if (l.length === 0) return;
      const next = Math.min(Math.max(indexRef.current + delta, 0), l.length - 1);
      setIndex(next);
      if (next >= l.length - LOAD_MORE_AHEAD) void loadMore();
    },
    [loadMore]
  );

  /** Shows `v`: jumps to it if it is already in the list, otherwise inserts it right after the current video. */
  const openVideo = useCallback((v: Video) => {
    const existing = listRef.current.findIndex((x) => x.id === v.id);
    if (existing >= 0) {
      setIndex(existing);
      return;
    }
    const at = indexRef.current + 1;
    setList((l) => [...l.slice(0, at), v, ...l.slice(at)]);
    setIndex(at);
  }, []);

  const patch = useCallback((id: string, p: Partial<Video>) => setList((l) => l.map((v) => (v.id === id ? { ...v, ...p } : v))), []);

  return {
    video: list[index] as Video | undefined,
    next: list[index + 1] as Video | undefined,
    canGoPrev: index > 0,
    canGoNext: index < list.length - 1 || !!cursor,
    status,
    error,
    load,
    go,
    openVideo,
    patch,
  };
}
