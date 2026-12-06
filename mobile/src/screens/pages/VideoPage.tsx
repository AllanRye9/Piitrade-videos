import { useCallback } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { api } from '../../api';
import PageHeader from '../../components/PageHeader';
import VerticalFeed from '../../components/VerticalFeed';
import { usePagedVideos } from '../../lib/usePagedVideos';
import { useApp } from '../../state/AppContext';
import { colors, radius, space } from '../../theme';

/** One video opened from a link or a notification. */
export default function VideoPage({ videoId, covered }: { videoId: string; covered: boolean }) {
  const app = useApp();
  const list = usePagedVideos(async () => ({ videos: [(await api.getVideo(videoId)).video] }), `video:${videoId}`);
  const { pushPage, popPage } = app;
  const { remove } = list;
  const openAccount = useCallback((handle: string) => pushPage({ name: 'account', handle }), [pushPage]);
  const openTag = useCallback((tag: string) => pushPage({ name: 'tag', tag }), [pushPage]);
  const removed = useCallback(
    (id: string) => {
      remove(id);
      popPage();
    },
    [remove, popPage]
  );

  return (
    <View style={styles.fill}>
      {list.status === 'ready' && list.videos.length > 0 ? (
        <VerticalFeed videos={list.videos} paused={covered} onPatch={list.patch} onRemove={removed} onOpenAccount={openAccount} onOpenTag={openTag} />
      ) : list.status === 'error' ? (
        <View style={styles.center} accessibilityRole="alert">
          <Text style={styles.title}>This video is not available</Text>
          {list.error ? <Text style={styles.sub}>{list.error}</Text> : null}
          <Pressable onPress={list.retry} style={styles.button} accessibilityRole="button">
            <Text style={styles.buttonText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.center} accessibilityLabel="Loading video">
          <ActivityIndicator color={colors.text} />
        </View>
      )}
      <PageHeader onBack={popPage} overlay />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  sub: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
  button: { paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  buttonText: { color: colors.text, fontWeight: '700' },
});
