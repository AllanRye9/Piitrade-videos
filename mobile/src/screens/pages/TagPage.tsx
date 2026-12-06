import { useCallback } from 'react';
import { View, StyleSheet } from 'react-native';
import { api } from '../../api';
import PageHeader from '../../components/PageHeader';
import PagedGrid from '../../components/PagedGrid';
import { usePagedVideos } from '../../lib/usePagedVideos';
import { useApp } from '../../state/AppContext';
import { colors } from '../../theme';
import type { Video } from '../../types';

/** The videos carrying one hashtag, newest first, loading more as you scroll. */
export default function TagPage({ tag }: { tag: string }) {
  const app = useApp();
  const list = usePagedVideos((cursor) => api.getHashtagVideos(tag, cursor), `tag:${tag}`);
  const { pushPage, popPage } = app;
  const open = useCallback((videos: Video[], index: number) => pushPage({ name: 'viewer', videos, index, title: `#${tag}` }), [pushPage, tag]);

  return (
    <View style={styles.fill}>
      <PageHeader title={`#${tag}`} onBack={popPage} />
      <PagedGrid list={list} onOpen={open} emptyText="No videos with this hashtag yet." />
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, backgroundColor: colors.bg } });
