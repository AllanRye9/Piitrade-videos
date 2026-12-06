import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactElement } from 'react';
import { useCallback } from 'react';
import type { usePagedVideos } from '../lib/usePagedVideos';
import { colors, radius, space } from '../theme';
import type { Video } from '../types';
import VideoGrid from './VideoGrid';

type PagedList = ReturnType<typeof usePagedVideos>;

interface Props {
  list: PagedList;
  /** Called with every video in the list and the position of the one tapped. */
  onOpen: (videos: Video[], index: number) => void;
  emptyText: string;
  /** Shown above the grid in every state (hashtag chips, a profile card). */
  header?: ReactElement | null;
}

/** A paged list of videos as a grid, with its loading, error, empty and "could not load more" states. */
export default function PagedGrid({ list, onOpen, emptyText, header = null }: Props) {
  const { videos } = list;
  const open = useCallback((_video: Video, index: number) => onOpen(videos, index), [onOpen, videos]);

  if (list.status === 'loading' && videos.length === 0) {
    return (
      <View style={styles.fill}>
        {header}
        <View style={styles.center} accessibilityLabel="Loading videos">
          <ActivityIndicator color={colors.text} />
        </View>
      </View>
    );
  }
  if (list.status === 'error' && videos.length === 0) {
    return (
      <View style={styles.fill}>
        {header}
        <View style={styles.center} accessibilityRole="alert">
          <Text style={styles.title}>Could not load videos</Text>
          {list.error ? <Text style={styles.sub}>{list.error}</Text> : null}
          <Pressable onPress={list.retry} style={styles.button} accessibilityRole="button">
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <VideoGrid
        videos={videos}
        onPress={open}
        onEndReached={list.loadMore}
        loadingMore={list.loadingMore}
        refreshing={list.refreshing}
        onRefresh={list.refresh}
        header={header}
        empty={
          <View style={styles.center}>
            <Text style={styles.sub}>{emptyText}</Text>
          </View>
        }
      />
      {list.moreError ? (
        <Pressable onPress={list.loadMore} style={styles.moreError} accessibilityRole="button">
          <Text style={styles.sub}>{list.moreError} Tap to retry.</Text>
        </Pressable>
      ) : null}
      {list.refreshError ? (
        <View style={styles.moreError} accessibilityRole="alert">
          <Text style={styles.sub}>{list.refreshError}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl, minHeight: 200 },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  sub: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
  button: { paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  buttonText: { color: colors.text, fontWeight: '700' },
  moreError: { padding: space.md, alignItems: 'center', backgroundColor: colors.surface },
});
