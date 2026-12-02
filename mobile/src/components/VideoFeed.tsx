import React, { useCallback, useRef, useState } from 'react';
import { FlatList, RefreshControl } from 'react-native';
import type { ViewToken } from '@react-native/virtualized-lists';
import type { Video } from '../types';
import { colors } from '../theme';
import VideoCard from './VideoCard';

interface Props {
  videos: Video[];
  height: number;
  bottomInset?: number;
  onNearEnd?: () => void;
  onRefresh?: () => Promise<void> | void;
  /** Index to scroll to initially (used by profile/tag viewers). */
  initialIndex?: number;
  /** Pause everything (e.g. a page is open on top of this feed) so audio doesn't play underneath. */
  suspended?: boolean;
}

export default function VideoFeed({ videos, height, bottomInset, onNearEnd, onRefresh, initialIndex = 0, suspended = false }: Props) {
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [refreshing, setRefreshing] = useState(false);

  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems.find((v) => v.isViewable && typeof v.index === 'number');
    if (first && typeof first.index === 'number') setActiveIndex(first.index);
  }).current;

  const viewConfig = useRef({ itemVisiblePercentThreshold: 70 }).current;

  const refresh = useCallback(async () => {
    if (!onRefresh) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  }, [onRefresh]);

  return (
    <FlatList
      data={videos}
      keyExtractor={(v) => v.id}
      extraData={`${activeIndex}-${suspended}`}
      renderItem={({ item, index }) => (
        <VideoCard video={item} active={index === activeIndex} preload={index === activeIndex + 1} suspended={suspended} height={height} bottomInset={bottomInset} />
      )}
      pagingEnabled
      snapToInterval={height}
      snapToAlignment="start"
      decelerationRate="fast"
      showsVerticalScrollIndicator={false}
      getItemLayout={(_d, index) => ({ length: height, offset: height * index, index })}
      initialScrollIndex={initialIndex}
      onViewableItemsChanged={onViewable}
      viewabilityConfig={viewConfig}
      windowSize={3}
      initialNumToRender={2}
      maxToRenderPerBatch={2}
      removeClippedSubviews
      onEndReachedThreshold={2}
      onEndReached={onNearEnd}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.text} /> : undefined}
    />
  );
}
