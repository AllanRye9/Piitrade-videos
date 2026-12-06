import { useCallback } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api';
import { Icon } from '../components/ui';
import VerticalFeed from '../components/VerticalFeed';
import { usePagedVideos } from '../lib/usePagedVideos';
import { useApp } from '../state/AppContext';
import { colors, radius, space } from '../theme';

/**
 * The home screen: the latest videos, one at a time, with search, notifications, upload and profile in the top bar.
 * Loading, failing and having nothing to show each have their own screen with a way forward; nothing here throws.
 */
export default function FeedScreen() {
  const app = useApp();
  const insets = useSafeAreaInsets();
  const feed = usePagedVideos((cursor) => api.listVideos(cursor), 'feed');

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

  return (
    <View style={styles.fill}>
      {body}

      <View style={[styles.topBar, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
        <Pressable onPress={() => app.pushPage({ name: 'discover' })} accessibilityRole="button" accessibilityLabel="Search and discover" hitSlop={8} style={styles.iconButton}>
          <Icon name="search" size={22} color={colors.text} />
        </Pressable>
        <View style={styles.spacer} />
        <Pressable onPress={() => app.requireAuth('Sign in to upload', () => app.openSheet({ type: 'upload' }))} accessibilityRole="button" accessibilityLabel="Upload a video" hitSlop={8} style={styles.iconButton}>
          <Icon name="add" size={26} color={colors.text} />
        </Pressable>
        <Pressable onPress={() => app.requireAuth('Sign in to see notifications', () => app.openSheet({ type: 'notifications' }))} accessibilityRole="button" accessibilityLabel="Notifications" hitSlop={8} style={styles.iconButton}>
          <Icon name="notifications-outline" size={22} color={colors.text} />
          {app.unreadCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{app.unreadCount > 9 ? '9+' : app.unreadCount}</Text>
            </View>
          )}
        </Pressable>
        <Pressable onPress={profile} accessibilityRole="button" accessibilityLabel="Profile" hitSlop={8} style={styles.iconButton}>
          <Icon name="person-circle-outline" size={24} color={colors.text} />
        </Pressable>
      </View>

      {feed.refreshError && feed.videos.length > 0 && (
        <View style={[styles.banner, { top: insets.top + 56 }]} accessibilityRole="alert">
          <Text style={styles.bannerText}>{feed.refreshError}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  sub: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
  button: { marginTop: space.sm, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  buttonText: { color: colors.text, fontWeight: '700' },
  link: { color: colors.textMuted, fontSize: 14, marginTop: space.sm },
  topBar: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.md, gap: space.sm },
  spacer: { flex: 1 },
  iconButton: { width: 40, height: 40, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: colors.text, fontSize: 10, fontWeight: '800' },
  banner: { position: 'absolute', alignSelf: 'center', paddingHorizontal: space.lg, paddingVertical: space.sm, borderRadius: radius.pill, backgroundColor: colors.surfaceHigh },
  bannerText: { color: colors.text, fontSize: 13 },
});
