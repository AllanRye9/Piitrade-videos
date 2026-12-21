import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, isSignedIn, requestSignIn } from './lib/api';
import GuestNudge from './features/feed/GuestNudge';
import SiteBanners from './components/SiteBanners';
import AppDownloadPopup from './components/AppDownloadPopup';
import type { Video } from './lib/types';
import VideoFeed from './features/feed/VideoFeed';
import TopBar, { FeedMode } from './components/TopBar';
import { SideNav, BottomNav } from './components/AppNav';
import { EmptyState, btnPrimary } from './components/ui';
import { Film, WifiOff } from 'lucide-react';
import UploadStatus from './features/upload/UploadStatus';
import { setUploadedHandler } from './features/upload/uploadManager';
import ProfileSettings from './features/account/ProfileSettings';
import NotificationsPanel from './features/account/NotificationsPanel';
import { registerFirstInteractionAutoUnmute } from './lib/soundPreference';
import { ensureProfileLoaded, getProfileState, subscribeProfile } from './features/account/profileStore';

const UploadModal = lazy(() => import('./features/upload/UploadModal'));

// How often to refresh the unread-notifications badge in the
// background. There's no WebSocket/push infra in this app (a real
// "live" badge would need one), so this is a deliberately cheap
// approximation — good enough for "did something happen recently"
// without building real-time infrastructure for it.
const NOTIFICATION_POLL_MS = 30_000;

/** Runs a feed request, and once more shortly after if it fails (a cold server or a dropped connection often clears at once). */
async function withRetry<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch {
    await new Promise((r) => setTimeout(r, 700));
    return run();
  }
}

export default function App() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searching, setSearching] = useState(false);
  // 'trending' is a capped, non-paginated top-50 list (see GET
  // /api/videos/trending) — a safe addition alongside the existing
  // cursor-paginated 'latest' feed rather than a replacement for it.
  const [mode, setMode] = useState<FeedMode>('latest');
  const profile = useSyncExternalStore(subscribeProfile, getProfileState);
  // Each feed request (latest / trending / search) takes a ticket; only the newest ticket may write results. Without
  // this, a slow earlier response (say the initial feed) lands after a search or tab switch and overwrites it.
  const feedTicket = useRef(0);
  // The tab and search state as of now, for callbacks that outlive a render (the search box's debounce fires after
  // the tab may have changed).
  const modeRef = useRef<FeedMode>('latest');
  const searchingRef = useRef(false);
  modeRef.current = mode;
  searchingRef.current = searching;

  // Registered once, here, rather than per-VideoCard — it only needs
  // one document-level listener for the whole app, and mounting
  // several VideoCards (VideoFeed keeps more than the active one
  // mounted) would otherwise register (and no-op) it redundantly.
  useEffect(() => {
    registerFirstInteractionAutoUnmute();
    ensureProfileLoaded();

    function refreshUnreadCount() {
      if (document.visibilityState === 'hidden') return; // no point polling for a tab nobody is looking at
      api
        .getNotifications()
        .then((res) => setUnreadCount(res.unreadCount))
        .catch(() => {}); // a failed background poll just tries again next interval
    }
    refreshUnreadCount();
    const interval = setInterval(refreshUnreadCount, NOTIFICATION_POLL_MS);
    document.addEventListener('visibilitychange', refreshUnreadCount); // catch up the moment the tab returns
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshUnreadCount);
    };
  }, []);

  function loadAll() {
    setLoading(true);
    setError(null);
    setSearching(false);
    const ticket = ++feedTicket.current;
    withRetry(() => api.listVideos())
      .then((res) => {
        if (ticket !== feedTicket.current) return;
        setVideos(res.videos);
        setNextCursor(res.nextCursor);
      })
      .catch((err) => { if (ticket === feedTicket.current) setError(err instanceof Error ? err.message : 'Failed to load videos'); })
      .finally(() => { if (ticket === feedTicket.current) setLoading(false); });
  }

  function loadTrending() {
    setLoading(true);
    setError(null);
    setSearching(false);
    setNextCursor(null); // trending has no further pages to load
    const ticket = ++feedTicket.current;
    withRetry(() => api.getTrendingVideos())
      .then((res) => { if (ticket === feedTicket.current) setVideos(res.videos); })
      .catch((err) => { if (ticket === feedTicket.current) setError(err instanceof Error ? err.message : 'Failed to load trending videos'); })
      .finally(() => { if (ticket === feedTicket.current) setLoading(false); });
  }

  function loadForYou() {
    setLoading(true);
    setError(null);
    setSearching(false);
    setNextCursor(null); // like trending, a capped list with no further pages
    const ticket = ++feedTicket.current;
    withRetry(() => api.getForYouVideos())
      .then((res) => { if (ticket === feedTicket.current) setVideos(res.videos); })
      .catch((err) => { if (ticket === feedTicket.current) setError(err instanceof Error ? err.message : 'Failed to load your feed'); })
      .finally(() => { if (ticket === feedTicket.current) setLoading(false); });
  }

  function switchMode(next: FeedMode) {
    setMode(next);
    modeRef.current = next;
    if (next === 'trending') loadTrending();
    else if (next === 'forYou') loadForYou();
    else loadAll();
  }

  // Fetches the next page and appends it — called by VideoFeed once the
  // viewer scrolls near the end of what's currently loaded. Skipped
  // entirely while a search is active (search results aren't paginated)
  // or there's nothing further to fetch — which includes 'trending'
  // mode, a fixed top-50 list with no cursor at all.
  function loadMore() {
    if (mode !== 'latest' || searching || loadingMore || !nextCursor) return;
    setLoadingMore(true);
    const ticket = feedTicket.current;
    api
      .listVideos(nextCursor)
      .then((res) => {
        if (ticket !== feedTicket.current) return; // the feed was reloaded or switched meanwhile; this page belongs to the old one
        setVideos((prev) => {
          const have = new Set(prev.map((v) => v.id));
          return [...prev, ...res.videos.filter((v) => !have.has(v.id))];
        });
        setNextCursor(res.nextCursor);
      })
      .catch(() => {}) // a failed "load more" isn't worth interrupting an otherwise-working feed over
      .finally(() => setLoadingMore(false));
  }

  useEffect(loadAll, []);

  function handleSearch(query: string) {
    if (!query) {
      // The search box reports an empty query when the page opens and whenever it is cleared. Only a real search needs
      // undoing; otherwise this would reload (and, on a quick tab change, overwrite) the feed that is already showing.
      if (searchingRef.current) switchMode(modeRef.current);
      return;
    }
    setLoading(true);
    setError(null);
    setSearching(true);
    setNextCursor(null);
    const ticket = ++feedTicket.current;
    api
      .searchVideos(query)
      .then((res) => { if (ticket === feedTicket.current) setVideos(res.videos); })
      .catch((err) => { if (ticket === feedTicket.current) setError(err instanceof Error ? err.message : 'Search failed'); })
      .finally(() => { if (ticket === feedTicket.current) setLoading(false); });
  }

  // Uploads run in the background (see uploadManager.ts): the dialog closes
  // as soon as the person taps Post, and the finished video lands here.
  useEffect(() => {
    setUploadedHandler((video: Video) => setVideos((prev) => [video, ...prev]));
    return () => setUploadedHandler(null);
  }, []);

  const openUpload = () => (isSignedIn() ? setShowUpload(true) : requestSignIn());

  return (
    // Layout: banners on top; below them a side rail (large screens only) and the main column. The
    // main column is a slim solid header (TopBar), the video stage, and a bottom tab bar (phones only).
    // All chrome sits BESIDE the stage, never on it, so the video keeps its full area and its own
    // aspect ratio — it is always shown whole (see VideoCard), never zoomed to fill.
    <div className="h-dvh w-full bg-canvas text-fg flex flex-col overflow-hidden">
      <SiteBanners />
      <AppDownloadPopup />
      <div className="flex flex-1 min-h-0">
        <SideNav onUploadClick={openUpload} onNotificationsClick={() => setShowNotifications(true)} unreadCount={unreadCount} />
        <div className="flex flex-1 min-w-0 flex-col">
          <TopBar
            mode={mode}
            onModeChange={switchMode}
            onSearch={handleSearch}
            onUploadClick={openUpload}
            onSettingsClick={() => setShowSettings(true)}
            onNotificationsClick={() => setShowNotifications(true)}
            unreadCount={unreadCount}
          />

          <main className="relative flex-1 min-h-0 w-full bg-stage lg:bg-canvas">
            {loading && (
              <div className="h-full w-full flex items-center justify-center" role="status" aria-label="Loading videos">
                <div className="skeleton h-full w-full max-w-[440px] sm:h-[92%] sm:rounded-card" />
              </div>
            )}
            {!loading && error && (
              <div className="h-full w-full">
                <EmptyState
                  icon={<WifiOff size={26} />}
                  title="Couldn’t load videos"
                  hint={error}
                  action={
                    <button type="button" onClick={() => switchMode(mode)} className={btnPrimary}>
                      Try again
                    </button>
                  }
                />
              </div>
            )}
            {!loading && !error && videos.length === 0 && (
              <div className="h-full w-full">
                <EmptyState
                  icon={<Film size={26} />}
                  title={searching ? 'No videos match your search' : 'No videos yet'}
                  hint={searching ? 'Try different words or a hashtag.' : 'Be the first to share something.'}
                  action={
                    !searching ? (
                      <button type="button" onClick={() => setShowUpload(true)} className={btnPrimary}>
                        Upload a video
                      </button>
                    ) : undefined
                  }
                />
              </div>
            )}
            {!loading && !error && videos.length > 0 && <VideoFeed videos={videos} onNearEnd={loadMore} onNotInterested={(id) => setVideos((prev) => prev.filter((v) => v.id !== id))} />}
          </main>

          <BottomNav onUploadClick={openUpload} onNotificationsClick={() => setShowNotifications(true)} unreadCount={unreadCount} />
        </div>
      </div>

      {showUpload && (
        <Suspense fallback={null}>
          <UploadModal onClose={() => setShowUpload(false)} />
        </Suspense>
      )}
      <UploadStatus onUploadAgain={() => setShowUpload(true)} />
      {showSettings && (
        <ProfileSettings displayName={profile.displayName} handle={profile.handle} onClose={() => setShowSettings(false)} />
      )}
      {showNotifications && (
        <NotificationsPanel onClose={() => setShowNotifications(false)} onRead={() => setUnreadCount(0)} />
      )}
      <GuestNudge />
    </div>
  );
}
