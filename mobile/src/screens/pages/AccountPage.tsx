import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { api } from '../../api';
import PageHeader from '../../components/PageHeader';
import VideoGrid from '../../components/VideoGrid';
import { mediaUrl } from '../../config';
import { errorMessage } from '../../lib/errors';
import { formatNumber } from '../../lib/format';
import { useApp } from '../../state/AppContext';
import { colors, radius, space } from '../../theme';
import type { AccountSummary, Video } from '../../types';

interface State {
  status: 'loading' | 'ready' | 'error';
  account: AccountSummary | null;
  videos: Video[];
  error: string | null;
}

/** A creator's profile: their details, a follow button and their videos. */
export default function AccountPage({ handle }: { handle: string }) {
  const app = useApp();
  const { pushPage, popPage } = app;
  const [state, setState] = useState<State>({ status: 'loading', account: null, videos: [], error: null });
  const [refreshing, setRefreshing] = useState(false);
  const [following, setFollowing] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const [followError, setFollowError] = useState<string | null>(null);
  const token = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'refresh') => {
      const mine = ++token.current;
      if (mode === 'initial') setState({ status: 'loading', account: null, videos: [], error: null });
      else setRefreshing(true);
      try {
        const r = await api.getAccount(handle);
        if (mine !== token.current) return;
        setState({ status: 'ready', account: r.account, videos: r.videos, error: null });
        setFollowing(!!r.account.isFollowing);
      } catch (e) {
        if (mine !== token.current) return;
        // A failed refresh keeps what is already on screen.
        setState((s) => (mode === 'refresh' && s.account ? s : { status: 'error', account: null, videos: [], error: errorMessage(e, 'Could not load this profile.') }));
      } finally {
        if (mine === token.current) setRefreshing(false);
      }
    },
    [handle]
  );

  useEffect(() => {
    void load('initial');
    return () => {
      token.current += 1;
    };
  }, [load]);

  const toggleFollow = () =>
    app.requireAuth('Sign in to follow creators', async () => {
      if (followBusy) return;
      const before = following;
      setFollowBusy(true);
      setFollowError(null);
      setFollowing(!before);
      try {
        const r = await api.followAccount(handle);
        if (r && typeof r.following === 'boolean') setFollowing(r.following);
      } catch (e) {
        setFollowing(before);
        setFollowError(errorMessage(e, 'Could not update follow.'));
      } finally {
        setFollowBusy(false);
      }
    });

  const open = useCallback((_video: Video, index: number) => pushPage({ name: 'viewer', videos: state.videos, index, title: state.account?.displayName || `@${handle}` }), [pushPage, state.videos, state.account, handle]);

  const { account } = state;
  // The account's own videos say whether this is the signed-in person's profile (there is nobody to follow then).
  const isOwn = !!account && state.videos.some((v) => v.uploader?.isOwn && v.uploader.handle === account.handle);
  const header = account ? (
    <View style={styles.profile}>
      {account.avatar ? (
        <Image source={{ uri: mediaUrl(account.avatar) }} style={styles.avatar} contentFit="cover" cachePolicy="memory-disk" />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback]}>
          <Text style={styles.avatarInitial}>{(account.displayName || account.handle).charAt(0).toUpperCase()}</Text>
        </View>
      )}
      <Text style={styles.name}>{account.displayName || `@${account.handle}`}</Text>
      <Text style={styles.handle}>@{account.handle}</Text>
      <View style={styles.stats}>
        <Stat value={account.videoCount} label="Videos" />
        <Stat value={account.followersCount} label="Followers" />
        <Stat value={account.totalLikes} label="Likes" />
      </View>
      {account.bio ? <Text style={styles.bio}>{account.bio}</Text> : null}
      {!isOwn && (
        <Pressable onPress={toggleFollow} disabled={followBusy} accessibilityRole="button" accessibilityState={{ selected: following }} style={[styles.follow, following && styles.following]}>
          <Text style={[styles.followText, following && styles.followingText]}>{following ? 'Following' : 'Follow'}</Text>
        </Pressable>
      )}
      {followError ? <Text style={styles.error}>{followError}</Text> : null}
    </View>
  ) : null;

  return (
    <View style={styles.fill}>
      <PageHeader title={account ? `@${account.handle}` : `@${handle}`} onBack={popPage} />
      {state.status === 'loading' ? (
        <View style={styles.center} accessibilityLabel="Loading profile">
          <ActivityIndicator color={colors.text} />
        </View>
      ) : state.status === 'error' ? (
        <View style={styles.center} accessibilityRole="alert">
          <Text style={styles.name}>Could not load this profile</Text>
          {state.error ? <Text style={styles.sub}>{state.error}</Text> : null}
          <Pressable onPress={() => load('initial')} style={styles.follow} accessibilityRole="button">
            <Text style={styles.followText}>Try again</Text>
          </Pressable>
        </View>
      ) : (
        <VideoGrid
          videos={state.videos}
          onPress={open}
          refreshing={refreshing}
          onRefresh={() => load('refresh')}
          header={header}
          empty={
            <View style={styles.center}>
              <Text style={styles.sub}>No videos yet.</Text>
            </View>
          }
        />
      )}
    </View>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statValue}>{formatNumber(value)}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl, minHeight: 200 },
  profile: { alignItems: 'center', gap: space.sm, padding: space.xl },
  avatar: { width: 88, height: 88, borderRadius: radius.pill },
  avatarFallback: { backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { color: colors.text, fontSize: 34, fontWeight: '800' },
  name: { color: colors.text, fontSize: 18, fontWeight: '800', textAlign: 'center' },
  handle: { color: colors.textMuted, fontSize: 14 },
  stats: { flexDirection: 'row', gap: space.xl, marginTop: space.sm },
  stat: { alignItems: 'center' },
  statValue: { color: colors.text, fontSize: 16, fontWeight: '800' },
  statLabel: { color: colors.textMuted, fontSize: 12 },
  bio: { color: colors.text, fontSize: 14, textAlign: 'center', marginTop: space.sm },
  follow: { marginTop: space.md, paddingHorizontal: space.xl * 1.5, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.brand },
  following: { backgroundColor: colors.surfaceRaised },
  followText: { color: colors.text, fontWeight: '800' },
  followingText: { color: colors.textMuted },
  error: { color: colors.danger, fontSize: 13 },
  sub: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
});
