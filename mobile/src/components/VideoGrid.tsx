import { memo, useCallback, useState } from 'react';
import type { ReactElement } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { ListRenderItem } from 'react-native';
import { Image } from 'expo-image';
import { Icon } from './ui';
import { mediaUrl } from '../config';
import { formatNumber } from '../lib/format';
import { colors, radius, space } from '../theme';
import type { Video } from '../types';

const COLUMNS = 3;
const GAP = 6;

interface CellProps {
  video: Video;
  index: number;
  size: number;
  onPress: (video: Video, index: number) => void;
}

const GridCell = memo(function GridCell({ video, index, size, onPress }: CellProps) {
  const [failed, setFailed] = useState(false);
  return (
    <Pressable onPress={() => onPress(video, index)} accessibilityRole="button" accessibilityLabel={video.title || 'Video'} style={[styles.cell, { width: size, height: Math.round((size * 16) / 9) }]}>
      {video.poster && !failed ? (
        <>
          {/* The poster is shown whole (contain); a dimmed blur of it fills any bars. Nothing is cropped. */}
          <Image source={{ uri: mediaUrl(video.poster) }} style={[StyleSheet.absoluteFill, styles.backdrop]} contentFit="cover" blurRadius={30} cachePolicy="memory-disk" recyclingKey={`${video.id}:bg`} transition={0} />
          <Image source={{ uri: mediaUrl(video.poster) }} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory-disk" recyclingKey={video.id} transition={120} onError={() => setFailed(true)} />
        </>
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.noPoster]}>
          <Icon name="play" size={22} color={colors.textFaint} />
        </View>
      )}
      <View style={styles.badge} pointerEvents="none">
        <Icon name="heart" size={12} color={colors.text} />
        <Text style={styles.badgeText}>{formatNumber(video.likes)}</Text>
      </View>
    </Pressable>
  );
});

interface Props {
  videos: Video[];
  onPress: (video: Video, index: number) => void;
  onEndReached?: () => void;
  loadingMore?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  header?: ReactElement | null;
  empty?: ReactElement | null;
}

/** Thumbnails in a 3-column grid. Cells are memoised and images cached, so scrolling and coming back stay smooth. */
export default function VideoGrid({ videos, onPress, onEndReached, loadingMore = false, refreshing = false, onRefresh, header = null, empty = null }: Props) {
  const { width } = useWindowDimensions();
  const size = Math.floor((width - GAP * (COLUMNS + 1)) / COLUMNS);
  const renderItem = useCallback<ListRenderItem<Video>>(({ item, index }) => <GridCell video={item} index={index} size={size} onPress={onPress} />, [size, onPress]);

  return (
    <FlatList
      data={videos}
      keyExtractor={(v) => v.id}
      renderItem={renderItem}
      numColumns={COLUMNS}
      columnWrapperStyle={styles.row}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.textMuted} style={styles.footer} /> : null}
      onEndReached={onEndReached}
      onEndReachedThreshold={1.5}
      refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} /> : undefined}
      initialNumToRender={12}
      maxToRenderPerBatch={12}
      windowSize={7}
      removeClippedSubviews
      keyboardShouldPersistTaps="handled"
    />
  );
}

const styles = StyleSheet.create({
  row: { gap: GAP, marginBottom: GAP, paddingHorizontal: GAP },
  cell: { backgroundColor: colors.stage, overflow: 'hidden', borderRadius: radius.sm },
  backdrop: { opacity: 0.5 },
  noPoster: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface },
  badge: { position: 'absolute', left: space.sm, bottom: space.sm, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.sm, paddingVertical: 2, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.45)' },
  badgeText: { color: colors.text, fontSize: 11, fontWeight: '700' },
  footer: { paddingVertical: space.lg },
});
