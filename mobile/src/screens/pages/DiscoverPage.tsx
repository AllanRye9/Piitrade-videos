import { useCallback, useEffect, useState } from 'react';
import type { ReactElement } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '../../api';
import { Icon } from '../../components/ui';
import PageHeader from '../../components/PageHeader';
import PagedGrid from '../../components/PagedGrid';
import VideoGrid from '../../components/VideoGrid';
import { errorMessage } from '../../lib/errors';
import { useDebounced } from '../../lib/useDebounced';
import { usePagedVideos } from '../../lib/usePagedVideos';
import { useApp } from '../../state/AppContext';
import { colors, radius, space } from '../../theme';
import type { AccountSummary, TrendingHashtag, Video } from '../../types';

type Tab = 'trending' | 'new';
const SEARCH_DELAY_MS = 350;

/** Trending hashtags, loaded once for the page; if they cannot load the chips are simply not shown. */
function useTrendingHashtags(): TrendingHashtag[] {
  const [hashtags, setHashtags] = useState<TrendingHashtag[]>([]);
  useEffect(() => {
    let cancelled = false;
    api
      .getTrendingHashtags()
      .then((r) => !cancelled && setHashtags(r.hashtags))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return hashtags;
}

function HashtagChips({ hashtags, onOpen }: { hashtags: TrendingHashtag[]; onOpen: (tag: string) => void }) {
  if (hashtags.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
      {hashtags.map((h) => (
        <Pressable key={h.tag} onPress={() => onOpen(h.tag)} accessibilityRole="button" accessibilityLabel={`Hashtag ${h.tag}`} style={styles.chip}>
          <Text style={styles.chipText}>#{h.tag}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function AccountsRow({ accounts, onOpen }: { accounts: AccountSummary[]; onOpen: (handle: string) => void }) {
  if (accounts.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled">
      {accounts.map((a) => (
        <Pressable key={a.handle} onPress={() => onOpen(a.handle)} accessibilityRole="button" accessibilityLabel={`Open ${a.displayName || a.handle}`} style={styles.chip}>
          <Icon name="person-circle-outline" size={16} color={colors.textMuted} />
          <Text style={styles.chipText}>{a.displayName || `@${a.handle}`}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Search results for `query`: matching accounts above matching videos. Remount it (key) for a new query. */
function SearchResults({ query, onOpenVideos, onOpenAccount }: { query: string; onOpenVideos: (videos: Video[], index: number, title: string) => void; onOpenAccount: (handle: string) => void }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'error'; videos: Video[]; accounts: AccountSummary[]; videosFailed: boolean; error: string | null }>({
    status: 'loading', videos: [], accounts: [], videosFailed: false, error: null,
  });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', videos: [], accounts: [], videosFailed: false, error: null });
    (async () => {
      // Videos and accounts are asked together; if one fails the other is still shown.
      const [videos, accounts] = await Promise.allSettled([api.searchVideos(query), api.discoverAccounts(query)]);
      if (cancelled) return;
      if (videos.status === 'rejected' && accounts.status === 'rejected') {
        setState({ status: 'error', videos: [], accounts: [], videosFailed: true, error: errorMessage(videos.reason, 'Search failed.') });
        return;
      }
      setState({
        status: 'ready',
        videos: videos.status === 'fulfilled' ? videos.value.videos : [],
        accounts: accounts.status === 'fulfilled' ? accounts.value.accounts : [],
        videosFailed: videos.status === 'rejected',
        error: null,
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [query, attempt]);

  const open = useCallback((_video: Video, index: number) => onOpenVideos(state.videos, index, `“${query}”`), [onOpenVideos, state.videos, query]);

  if (state.status === 'loading') {
    return (
      <View style={styles.center} accessibilityLabel="Searching">
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }
  if (state.status === 'error') {
    return (
      <View style={styles.center} accessibilityRole="alert">
        <Text style={styles.title}>Search failed</Text>
        {state.error ? <Text style={styles.sub}>{state.error}</Text> : null}
        <Pressable onPress={() => setAttempt((n) => n + 1)} style={styles.button} accessibilityRole="button">
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  const header = (
    <View>
      <AccountsRow accounts={state.accounts} onOpen={onOpenAccount} />
      {state.videosFailed ? (
        <Pressable onPress={() => setAttempt((n) => n + 1)} style={styles.inlineNote} accessibilityRole="button">
          <Text style={styles.sub}>Videos could not be loaded. Tap to retry.</Text>
        </Pressable>
      ) : null}
    </View>
  );
  return (
    <VideoGrid
      videos={state.videos}
      onPress={open}
      header={header}
      empty={
        state.accounts.length === 0 && !state.videosFailed ? (
          <View style={styles.center}>
            <Text style={styles.sub}>No results for “{query}”.</Text>
          </View>
        ) : null
      }
    />
  );
}

type OpenVideos = (videos: Video[], index: number, title: string) => void;

/** The Trending tab. It loads when it first appears, which is when Discover opens. */
function TrendingTab({ chips, onOpen }: { chips: ReactElement | null; onOpen: OpenVideos }) {
  const list = usePagedVideos(async () => ({ videos: (await api.getTrendingVideos()).videos }), 'trending');
  return <PagedGrid list={list} onOpen={(videos, index) => onOpen(videos, index, 'Trending')} emptyText="Nothing is trending yet." header={chips} />;
}

/** The New videos tab. It is only mounted once someone opens it, so it costs nothing until then. */
function NewTab({ chips, onOpen }: { chips: ReactElement | null; onOpen: OpenVideos }) {
  const list = usePagedVideos((cursor) => api.listVideos(cursor), 'new');
  return <PagedGrid list={list} onOpen={(videos, index) => onOpen(videos, index, 'New videos')} emptyText="No videos yet." header={chips} />;
}

/** Search, the Trending and New videos tabs, and trending hashtags. */
export default function DiscoverPage() {
  const app = useApp();
  const { pushPage, popPage } = app;
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), SEARCH_DELAY_MS);
  const [tab, setTab] = useState<Tab>('trending');
  const [visited, setVisited] = useState<Record<Tab, boolean>>({ trending: true, new: false });
  const hashtags = useTrendingHashtags();

  const openVideos = useCallback((videos: Video[], index: number, title: string) => pushPage({ name: 'viewer', videos, index, title }), [pushPage]);
  const openAccount = useCallback((handle: string) => pushPage({ name: 'account', handle }), [pushPage]);
  const openTag = useCallback((tag: string) => pushPage({ name: 'tag', tag }), [pushPage]);

  const select = (next: Tab) => {
    setTab(next);
    setVisited((v) => ({ ...v, [next]: true }));
  };
  const chips = hashtags.length > 0 ? <HashtagChips hashtags={hashtags} onOpen={openTag} /> : null;
  // Emptying the box goes straight back to browsing; the delay applies only while typing.
  const searching = query.length > 0 && text.trim().length > 0;

  return (
    <View style={styles.fill}>
      <PageHeader title="Discover" onBack={popPage}>
        <View style={styles.searchBox}>
          <Icon name="search" size={18} color={colors.textMuted} />
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder="Search videos, creators and hashtags"
            placeholderTextColor={colors.textFaint}
            style={styles.input}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={80}
            accessibilityLabel="Search"
          />
          {text.length > 0 && (
            <Pressable onPress={() => setText('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search">
              <Icon name="close" size={18} color={colors.textMuted} />
            </Pressable>
          )}
        </View>
        {!searching && (
          <View style={styles.tabs} accessibilityRole="tablist">
            {(
              [
                ['trending', 'Trending'],
                ['new', 'New videos'],
              ] as const
            ).map(([key, label]) => (
              <Pressable key={key} onPress={() => select(key)} accessibilityRole="tab" accessibilityState={{ selected: tab === key }} style={[styles.tab, tab === key && styles.tabActive]}>
                <Text style={[styles.tabText, tab === key && styles.tabTextActive]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </PageHeader>

      {searching ? (
        <SearchResults key={query} query={query} onOpenVideos={openVideos} onOpenAccount={openAccount} />
      ) : (
        <>
          <View style={tab === 'trending' ? styles.fill : styles.hidden}>
            <TrendingTab chips={chips} onOpen={openVideos} />
          </View>
          {visited.new && (
            <View style={tab === 'new' ? styles.fill : styles.hidden}>
              <NewTab chips={chips} onOpen={openVideos} />
            </View>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.bg },
  hidden: { display: 'none' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md, padding: space.xl, minHeight: 200 },
  title: { color: colors.text, fontSize: 17, fontWeight: '800' },
  sub: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
  button: { paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  buttonText: { color: colors.text, fontWeight: '700' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.sm, paddingHorizontal: space.md, height: 44, borderRadius: radius.pill, backgroundColor: colors.surface },
  input: { flex: 1, color: colors.text, fontSize: 15, paddingVertical: 0 },
  tabs: { flexDirection: 'row', marginTop: space.sm },
  tab: { flex: 1, alignItems: 'center', paddingVertical: space.md, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  tabActive: { borderBottomColor: colors.text },
  tabText: { color: colors.textMuted, fontSize: 15, fontWeight: '700' },
  tabTextActive: { color: colors.text },
  chips: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.md },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surface },
  chipText: { color: colors.text, fontSize: 13, fontWeight: '700' },
  inlineNote: { padding: space.md, alignItems: 'center' },
});
