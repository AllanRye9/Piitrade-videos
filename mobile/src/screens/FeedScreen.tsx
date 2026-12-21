import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api';
import { Icon } from '../components/ui';
import TabBar from '../components/TabBar';
import VerticalFeed from '../components/VerticalFeed';
import { usePagedVideos } from '../lib/usePagedVideos';
import { useApp } from '../state/AppContext';
import { colors, radius, space } from '../theme';

type FeedMode = 'latest' | 'forYou' | 'trending';
const MODES: { id: FeedMode; label: string }[] = [
  { id: 'latest', label: 'Latest' },
  { id: 'forYou', label: 'For You' },
  { id: 'trending', label: 'Trending' },
];

/**
 * The home screen: the latest videos, one at a time, with search, notifications, upload and profile in the top bar.
 * Loading, failing and having nothing to show each have their own screen with a way forward; nothing here throws.
 */
export default function FeedScreen() {
  const app = useApp();
  const insets = useSafeAreaInsets();
  // Latest (paged), For You and Trending (one ranked list each). Switching restarts the list; videos you mark
  // "Not interested" leave it at once.
  const [mode, setMode] = useState<FeedMode>('latest');
  const feed = usePagedVideos(
    (cursor) => (mode === 'forYou' ? api.getForYouVideos() : mode === 'trending' ? api.getTrendingVideos() : api.listVideos(cursor)),
    `feed:${mode}`,
  );

  // A page (Discover, a profile, a hashtag…) covers the feed: hold the video underneath.
  const covered = app.pages.length > 0;

  const { pushPage } = app;
  const openAccount = useCallback((handle: string) => pushPage({ name: 'account', handle }), [pushPage]);
  const openTag = useCallback((tag: string) => pushPage({ name: 'tag', tag }), [pushPage]);

  const profile = () => (app.signedIn ? app.openSheet({ type: 'profile' }) : app.requireAuth('Sign in to see your profile', () => app.openSheet({ type: 'profile' })));

  let body;
  if (feed.status === 'loading' && feed.videos.length === 0) {
    body = (
      <View style={styles.center} accessibilityLabel="Loading videos">
        <ActivityIndicator color={colors.text} />
      </View>
    );
  } else if (feed.status === 'error' && feed.videos.length === 0) {
    body = (
      <View style={styles.center} accessibilityRole="alert">
        <Text style={styles.title}>Could not load videos</Text>
        {feed.error ? <Text style={styles.sub}>{feed.error}</Text> : null}
        <Pressable onPress={feed.retry} style={styles.button} accessibilityRole="button">
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  } else if (feed.videos.length === 0) {
    body = (
      <View style={styles.center}>
        <Text style={styles.title}>No videos yet</Text>
        <Text style={styles.sub}>Be the first to post one.</Text>
        <Pressable onPress={() => app.requireAuth('Sign in to upload', () => app.openSheet({ type: 'upload' }))} style={styles.button} accessibilityRole="button">
          <Text style={styles.buttonText}>Upload a video</Text>
        </Pressable>
        <Pressable onPress={feed.refresh} accessibilityRole="button" hitSlop={8}>
          <Text style={styles.link}>Refresh</Text>
        </Pressable>
      </View>
    );
  } else {
    body = (
      <VerticalFeed
        videos={feed.videos}
        paused={covered}
        onPatch={feed.patch}
        onRemove={feed.remove}
        onOpenAccount={openAccount}
        onOpenTag={openTag}
        onEndReached={feed.loadMore}
        onRefresh={feed.refresh}
        refreshing={feed.refreshing}
      />
    );
  }

  const upload = () => app.requireAuth('Sign in to upload', () => app.openSheet({ type: 'upload' }));
  const inbox = () => app.requireAuth('Sign in to see notifications', () => app.openSheet({ type: 'notifications' }));

  return (
    <View style={styles.fill}>
      {/* Header and tab bar sit outside the video, so nothing covers the picture. */}
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
        <View style={styles.brandRow} accessibilityRole="header">
          <View style={styles.logo}>
            <Text style={styles.logoLetter}>P</Text>
          </View>
          <Text style={styles.brand}>
            Piitrade <Text style={styles.brandSoft}>Videos</Text>
          </Text>
        </View>
        <Pressable onPress={() => app.pushPage({ name: 'discover' })} accessibilityRole="button" accessibilityLabel="Search and discover" hitSlop={8} style={styles.iconButton}>
          <Icon name="search" size={22} color={colors.text} />
        </Pressable>
      </View>

      <View style={styles.modes} accessibilityRole="tablist">
        {MODES.map((m) => (
          <Pressable
            key={m.id}
            onPress={() => setMode(m.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: mode === m.id }}
            hitSlop={6}
            style={[styles.mode, mode === m.id && styles.modeOn]}
          >
            <Text style={[styles.modeText, mode === m.id && styles.modeTextOn]}>{m.label}</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.stage}>
        {body}
        {feed.refreshError && feed.videos.length > 0 && (
          <View style={[styles.banner, { top: space.md }]} accessibilityRole="alert">
            <Text style={styles.bannerText}>{feed.refreshError}</Text>
          </View>
        )}
      </View>

      <TabBar unreadCount={app.unreadCount} onDiscover={() => app.pushPage({ name: 'discover' })} onUpload={upload} onInbox={inbox} onProfile={profile} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  stage: { flex: 1, backgroundColor: colors.stage },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, paddingBottom: space.sm, backgroundColor: colors.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  logo: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  logoLetter: { color: '#fff', fontSize: 18, fontWeight: '900' },
  brand: { color: colors.text, fontSize: 17, fontWeight: '800' },
  brandSoft: { color: colors.textFaint, fontWeight: '600' },
  modes: { flexDirection: 'row', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm, backgroundColor: colors.bg },
  mode: { paddingHorizontal: space.lg, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  modeOn: { backgroundColor: colors.brand },
  modeText: { color: colors.textMuted, fontSize: 13, fontWeight: '700' },
  modeTextOn: { color: '#fff' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  sub: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
  button: { marginTop: space.sm, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.brand },
  buttonText: { color: '#fff', fontWeight: '800' },
  link: { color: colors.textMuted, fontSize: 14, marginTop: space.sm },
  iconButton: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' },
  banner: { position: 'absolute', alignSelf: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: colors.surfaceHigh },
  bannerText: { color: colors.text, fontSize: 13 },
});
