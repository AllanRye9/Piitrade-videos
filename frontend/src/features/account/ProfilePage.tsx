import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Video } from '../../lib/types';
import { api } from '../../lib/api';
import VideoCard from '../feed/VideoCard';
import Avatar from '../../components/Avatar';
import { PageHeader, EmptyState, StatusLine, TileGridSkeleton, VideoGrid, PreviewFrame, inputBase } from '../../components/ui';
import ProfileSettings from './ProfileSettings';
import { ensureProfileLoaded, getProfileState, subscribeProfile, setProfileAvatar } from './profileStore';
import { getCommentedVideoIds, getRecentSearches, addRecentSearch, clearRecentSearches } from './profileActivity';
import {
  Heart,
  Bookmark,
  Download,
  MessageCircle,
  Search as SearchIcon,
  X,
  History,
  Camera,
  Loader2,
  Settings as SettingsIcon,
} from 'lucide-react';

type TabId = 'liked' | 'favorites' | 'downloads' | 'comments' | 'search';

const TABS: { id: TabId; label: string; icon: typeof Heart }[] = [
  { id: 'liked', label: 'Liked', icon: Heart },
  { id: 'favorites', label: 'Favorites', icon: Bookmark },
  { id: 'downloads', label: 'Downloads', icon: Download },
  { id: 'comments', label: 'Comments', icon: MessageCircle },
  { id: 'search', label: 'Search', icon: SearchIcon },
];

export default function ProfilePage() {
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>('liked');
  const [previewVideo, setPreviewVideo] = useState<Video | null>(null);

  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const profile = useSyncExternalStore(subscribeProfile, getProfileState);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Video[] | null>(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [recentSearches, setRecentSearches] = useState<string[]>(getRecentSearches());

  useEffect(() => {
    api
      .listVideos()
      .then((res) => setVideos(res.videos))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load your videos'))
      .finally(() => setLoading(false));

    ensureProfileLoaded();
  }, []);

  async function handleAvatarChange(f: File | null) {
    if (!f) return;
    setAvatarError(null);
    setAvatarUploading(true);
    try {
      const res = await api.uploadAvatar(f);
      setProfileAvatar(res.avatar);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'Could not update avatar');
    } finally {
      setAvatarUploading(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  }

  async function handleAvatarRemove() {
    setAvatarError(null);
    const previous = profile.avatar;
    setProfileAvatar(null);
    try {
      await api.deleteAvatar();
    } catch (err) {
      setProfileAvatar(previous);
      setAvatarError(err instanceof Error ? err.message : 'Could not remove avatar');
    }
  }

  const likedVideos = useMemo(() => videos.filter((v) => v.liked), [videos]);
  const favoriteVideos = useMemo(() => videos.filter((v) => v.favorited), [videos]);
  const downloadedVideos = useMemo(() => videos.filter((v) => v.saved), [videos]);
  const commentedVideos = useMemo(() => {
    const ids = new Set(getCommentedVideoIds());
    return videos.filter((v) => ids.has(v.id));
  }, [videos]);

  async function runSearch(q: string) {
    const trimmed = q.trim();
    if (!trimmed) {
      setSearchResults(null);
      return;
    }
    setSearchLoading(true);
    setSearchError(null);
    try {
      const res = await api.searchVideos(trimmed);
      setSearchResults(res.videos);
      addRecentSearch(trimmed);
      setRecentSearches(getRecentSearches());
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setSearchLoading(false);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    runSearch(searchQuery);
  }

  const emptyIcon = <Heart size={26} />;
  const grid = (list: Video[], title: string, hint: string) =>
    list.length === 0 ? <EmptyState icon={emptyIcon} title={title} hint={hint} /> : <VideoGrid videos={list} onOpen={setPreviewVideo} />;

  return (
    <div className="h-dvh w-full bg-canvas text-fg flex flex-col overflow-hidden">
      <PageHeader
        title={profile.displayName || 'Your profile'}
        right={
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            aria-label="Profile settings"
            className="tap-target -mr-2 flex items-center justify-center rounded-full text-fg-muted hover:text-fg hover:bg-white/5"
          >
            <SettingsIcon size={22} />
          </button>
        }
      />

      <section className="shrink-0 flex items-center gap-4 mx-auto w-full max-w-5xl pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-5 pb-4">
        <button
          type="button"
          onClick={() => avatarInputRef.current?.click()}
          disabled={avatarUploading}
          aria-label={profile.avatar ? 'Change profile photo' : 'Add profile photo'}
          className="relative h-20 w-20 rounded-full overflow-hidden bg-raised flex items-center justify-center shrink-0 disabled:opacity-60 ring-2 ring-line"
        >
          {avatarUploading ? <Loader2 size={20} className="text-fg-muted animate-spin" /> : <Avatar src={profile.avatar} size={80} alt="" />}
          {!avatarUploading && (
            <span className="absolute bottom-0 inset-x-0 bg-black/60 flex items-center justify-center py-1">
              <Camera size={12} className="text-white/90" />
            </span>
          )}
        </button>
        <input ref={avatarInputRef} type="file" accept="image/*" className="hidden" onChange={(e) => handleAvatarChange(e.target.files?.[0] || null)} />
        <div className="flex-1 min-w-0">
          <p className="text-lg font-extrabold tracking-tight truncate">{profile.displayName || 'Your profile'}</p>
          {profile.handle && <p className="text-sm text-fg-faint truncate">@{profile.handle}</p>}
          {profile.avatar && !avatarUploading && (
            <button type="button" onClick={handleAvatarRemove} className="mt-1 text-xs font-semibold text-fg-muted hover:text-fg underline">
              Remove photo
            </button>
          )}
        </div>
      </section>
      {avatarError && (
        <p role="alert" className="safe-left safe-right text-like text-xs text-center py-1.5">
          {avatarError}
        </p>
      )}

      <div role="tablist" aria-label="Your activity" className="shrink-0 flex items-center justify-start sm:justify-center gap-1 pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] border-b border-line overflow-x-auto no-scrollbar">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            onClick={() => setTab(id)}
            aria-selected={tab === id}
            aria-pressed={tab === id}
            className={`relative shrink-0 flex items-center gap-1.5 px-4 h-12 text-sm font-bold ${tab === id ? 'text-fg' : 'text-fg-faint hover:text-fg-muted'}`}
          >
            <Icon size={16} />
            {label}
            {tab === id && <span className="absolute bottom-0 inset-x-3 h-[3px] rounded-full bg-brand-orange" />}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto themed-scroll">
        <div className="mx-auto w-full max-w-5xl">
          {loading && <div className="pt-3"><TileGridSkeleton /></div>}
          {!loading && error && <StatusLine tone="error">{error}</StatusLine>}

          {!loading && !error && (
            <div className="pt-3">
              {tab === 'liked' && grid(likedVideos, 'Nothing liked yet', 'Videos you like will show up here.')}
              {tab === 'favorites' && grid(favoriteVideos, 'No favorites yet', 'Videos you save as a favorite will show up here.')}
              {tab === 'downloads' && grid(downloadedVideos, 'No downloads yet', 'Videos you download will show up here.')}
              {tab === 'comments' && grid(commentedVideos, 'No comments yet', 'Videos you’ve commented on will show up here.')}
              {tab === 'search' && (
                <div>
                  <form onSubmit={handleSearchSubmit} className="px-3 sm:px-4 pb-3">
                    <div className="relative">
                      <SearchIcon size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-faint" />
                      <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search all videos"
                        inputMode="search"
                        autoComplete="off"
                        aria-label="Search all videos"
                        className={`${inputBase} pl-10 pr-10`}
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => {
                            setSearchQuery('');
                            setSearchResults(null);
                          }}
                          aria-label="Clear search"
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-fg-muted"
                        >
                          <X size={16} />
                        </button>
                      )}
                    </div>
                  </form>

                  {!searchResults && recentSearches.length > 0 && (
                    <div className="px-3 sm:px-4 pb-4">
                      <div className="flex items-center justify-between mb-2">
                        <span className="flex items-center gap-1.5 text-fg-muted text-xs font-bold">
                          <History size={13} /> Recent searches
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            clearRecentSearches();
                            setRecentSearches([]);
                          }}
                          className="text-fg-faint text-xs font-semibold underline"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {recentSearches.map((q) => (
                          <button
                            key={q}
                            type="button"
                            onClick={() => {
                              setSearchQuery(q);
                              runSearch(q);
                            }}
                            className="bg-raised ring-1 ring-line text-fg text-[13px] font-semibold rounded-full px-3 py-1.5 hover:bg-hover"
                          >
                            {q}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {searchLoading && <StatusLine>Searching…</StatusLine>}
                  {searchError && <StatusLine tone="error">{searchError}</StatusLine>}
                  {searchResults && !searchLoading && !searchError && grid(searchResults, 'No matches', 'No videos matched that search.')}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showSettings && <ProfileSettings displayName={profile.displayName} handle={profile.handle} onClose={() => setShowSettings(false)} />}

      {previewVideo && (
        <PreviewFrame onClose={() => setPreviewVideo(null)}>
          <VideoCard video={previewVideo} active />
        </PreviewFrame>
      )}
    </div>
  );
}
