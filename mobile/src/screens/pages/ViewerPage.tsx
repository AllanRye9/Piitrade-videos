import { useCallback, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import PageHeader from '../../components/PageHeader';
import VerticalFeed from '../../components/VerticalFeed';
import { useApp } from '../../state/AppContext';
import type { PageDescriptor } from '../../state/AppContext';
import { colors, space } from '../../theme';
import type { Video } from '../../types';

type ViewerDescriptor = Extract<PageDescriptor, { name: 'viewer' }>;

/** A list of videos (from a grid) played full screen, starting at the one that was tapped. */
export default function ViewerPage({ page, covered }: { page: ViewerDescriptor; covered: boolean }) {
  const app = useApp();
  const [videos, setVideos] = useState<Video[]>(() => (Array.isArray(page.videos) ? page.videos : []));
  const patch = useCallback((id: string, changes: Partial<Video>) => setVideos((list) => list.map((v) => (v.id === id ? { ...v, ...changes } : v))), []);
  const remove = useCallback((id: string) => setVideos((list) => list.filter((v) => v.id !== id)), []);
  const { pushPage, popPage } = app;
  const openAccount = useCallback((handle: string) => pushPage({ name: 'account', handle }), [pushPage]);
  const openTag = useCallback((tag: string) => pushPage({ name: 'tag', tag }), [pushPage]);

  return (
    <View style={styles.fill}>
      {videos.length > 0 ? (
        <VerticalFeed videos={videos} startIndex={page.index} paused={covered} onPatch={patch} onRemove={remove} onOpenAccount={openAccount} onOpenTag={openTag} />
      ) : (
        <View style={styles.center}>
          <Text style={styles.sub}>There are no videos to show.</Text>
        </View>
      )}
      <PageHeader title={page.title} onBack={popPage} overlay />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  sub: { color: colors.textMuted, fontSize: 14 },
});
