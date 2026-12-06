import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import type { ListRenderItem, ViewToken } from 'react-native';
import { useAppIsActive } from '../lib/useAppIsActive';
import { useApp } from '../state/AppContext';
import { mutedStore, setMuted } from '../state/stores';
import { colors } from '../theme';
import type { Video } from '../types';
import FeedItem from './FeedItem';

interface Props {
  videos: Video[];
  /** Which video to open on (viewer pages). */
  startIndex?: number;
  /** Something covers the feed: hold every video. */
  paused?: boolean;
  onPatch: (id: string, changes: Partial<Video>) => void;
  onRemove?: (id: string) => void;
  onOpenAccount: (handle: string) => void;
  onOpenTag: (tag: string) => void;
  /** Called when the last videos come near. */
  onEndReached?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}

const VIEWABILITY = { itemVisiblePercentThreshold: 80, minimumViewTime: 120 } as const;

/**
 * A full-screen, one-video-at-a-time list. Only the video on screen plays; the next one is prepared so a swipe starts
 * at once; the rest show their poster. Playback holds while the app is in the background or `paused` is set.
 */
export default function VerticalFeed({ videos, startIndex = 0, paused = false, onPatch, onRemove, onOpenAccount, onOpenTag, onEndReached, onRefresh, refreshing = false }: Props) {
  const app = useApp();
  const appActive = useAppIsActive();
  const muted = useSyncExternalStore(mutedStore.subscribe, () => mutedStore.get().muted);
  const [height, setHeight] = useState(0);
  const firstIndex = Math.min(Math.max(startIndex, 0), Math.max(videos.length - 1, 0));
  const [activeIndex, setActiveIndex] = useState(firstIndex);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const watcher = useRef(Symbol('feed'));

  const activeId = videos[activeIndex]?.id ?? null;
  const hold = paused || !appActive;

  // The guest prompt counts only time spent actually watching.
  const watching = playingId !== null && playingId === activeId && !hold;
  useEffect(() => {
    app.setWatching(watcher.current, watching);
    return () => app.setWatching(watcher.current, false);
    // `app.setWatching` is stable (see AppContext); `watching` is what changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching]);

  // The list can shrink (a video was deleted): keep the active position inside it.
  useEffect(() => {
    if (activeIndex > 0 && activeIndex >= videos.length) setActiveIndex(Math.max(videos.length - 1, 0));
  }, [videos.length, activeIndex]);

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find((v) => v.isViewable && typeof v.index === 'number');
    if (first && typeof first.index === 'number') setActiveIndex(first.index);
  }).current;

  const onPlayingChange = useCallback((id: string, playing: boolean) => setPlayingId((current) => (playing ? id : current === id ? null : current)), []);
  const toggleMute = useCallback(() => setMuted(!mutedStore.get().muted), []);

  const renderItem = useCallback<ListRenderItem<Video>>(
    ({ item, index }) => (
      <FeedItem
        video={item}
        height={height}
        active={index === activeIndex}
        preload={index === activeIndex + 1}
        paused={hold}
        muted={muted}
        onPatch={onPatch}
        onRemove={onRemove}
        onPlayingChange={onPlayingChange}
        onOpenAccount={onOpenAccount}
        onOpenTag={onOpenTag}
        onToggleMute={toggleMute}
      />
    ),
    [height, activeIndex, hold, muted, onPatch, onRemove, onPlayingChange, onOpenAccount, onOpenTag, toggleMute]
  );

  const getItemLayout = useCallback((_: ArrayLike<Video> | null | undefined, index: number) => ({ length: height, offset: height * index, index }), [height]);
  const refreshControl = useMemo(
    () => (onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} progressViewOffset={80} /> : undefined),
    [onRefresh, refreshing]
  );

  return (
    <View style={styles.fill} onLayout={(e) => setHeight(Math.round(e.nativeEvent.layout.height))}>
      {height > 0 && (
        <FlatList
          data={videos}
          keyExtractor={(v) => v.id}
          renderItem={renderItem}
          extraData={[activeIndex, hold, muted, height]}
          getItemLayout={getItemLayout}
          initialScrollIndex={firstIndex}
          pagingEnabled
          decelerationRate="fast"
          disableIntervalMomentum
          showsVerticalScrollIndicator={false}
          windowSize={3}
          initialNumToRender={1}
          maxToRenderPerBatch={2}
          removeClippedSubviews
          viewabilityConfig={VIEWABILITY}
          onViewableItemsChanged={onViewableItemsChanged}
          onEndReached={onEndReached}
          onEndReachedThreshold={2}
          refreshControl={refreshControl}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
});
