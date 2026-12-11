import { useEffect, useState, useSyncExternalStore } from 'react';
import { useParams } from 'react-router-dom';
import type { AccountSummary, Video } from '../../lib/types';
import { api } from '../../lib/api';
import Avatar from '../../components/Avatar';
import VideoCard from '../feed/VideoCard';
import { getProfileState, subscribeProfile } from './profileStore';
import { Loader2, Film } from 'lucide-react';
import { PageHeader, EmptyState, StatusLine, TileGridSkeleton, VideoGrid, PreviewFrame, btnPrimary, btnSecondary } from '../../components/ui';
import { compactCount } from '../../lib/format';

export default function AccountPage() {
  const { handle } = useParams<{ handle: string }>();
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<Video | null>(null);
  const [followBusy, setFollowBusy] = useState(false);
  const ownProfile = useSyncExternalStore(subscribeProfile, getProfileState);
  const isOwnAccount = !!account && !!ownProfile.handle && account.handle === ownProfile.handle;

  useEffect(() => {
    if (!handle) return;
    setLoading(true);
    setError(null);
    api
      .getAccount(handle)
      .then((res) => {
        setAccount(res.account);
        setVideos(res.videos);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load this account'))
      .finally(() => setLoading(false));
  }, [handle]);

  async function toggleFollow() {
    if (!account || followBusy) return;
    setFollowBusy(true);
    // Optimistic — matches the like/save pattern used throughout
    // VideoCard, reverted below only if the request actually fails.
    const wasFollowing = !!account.isFollowing;
    setAccount((prev) =>
      prev ? { ...prev, isFollowing: !wasFollowing, followersCount: prev.followersCount + (wasFollowing ? -1 : 1) } : prev
    );
    try {
      const res = await api.followAccount(account.handle);
      setAccount((prev) => (prev ? { ...prev, isFollowing: res.following, followersCount: res.followersCount } : prev));
    } catch {
      setAccount((prev) => (prev ? { ...prev, isFollowing: wasFollowing, followersCount: prev.followersCount } : prev));
    } finally {
      setFollowBusy(false);
    }
  }

  return (
    <div className="h-dvh w-full bg-canvas text-fg flex flex-col overflow-hidden">
      <PageHeader title={account ? `@${account.handle}` : 'Account'} />

      <div className="flex-1 overflow-y-auto themed-scroll">
        <div className="mx-auto w-full max-w-5xl">
          {loading && <TileGridSkeleton count={8} />}
          {!loading && error && <StatusLine tone="error">{error}</StatusLine>}

          {!loading && !error && account && (
            <>
              <section className="flex flex-col items-center gap-1.5 px-4 pt-8 pb-6 text-center sm:flex-row sm:items-center sm:gap-6 sm:text-left sm:px-8">
                <Avatar src={account.avatar} size={104} alt={account.handle} className="ring-2 ring-line" />
                <div className="flex-1 min-w-0 flex flex-col items-center sm:items-start gap-1">
                  <h2 className="text-xl font-extrabold tracking-tight truncate max-w-full">{account.displayName || `@${account.handle}`}</h2>
                  <p className="text-sm text-fg-faint">@{account.handle}</p>
                  <dl className="mt-2 flex items-center gap-5 text-sm">
                    {account.followingCount !== undefined && (
                      <div className="flex items-baseline gap-1.5">
                        <dt className="sr-only">Following</dt>
                        <dd className="font-extrabold">{compactCount(account.followingCount)}</dd>
                        <span className="text-fg-muted">Following</span>
                      </div>
                    )}
                    <div className="flex items-baseline gap-1.5">
                      <dt className="sr-only">Followers</dt>
                      <dd className="font-extrabold">{compactCount(account.followersCount)}</dd>
                      <span className="text-fg-muted">Followers</span>
                    </div>
                    <div className="flex items-baseline gap-1.5">
                      <dt className="sr-only">Likes</dt>
                      <dd className="font-extrabold">{compactCount(account.totalLikes)}</dd>
                      <span className="text-fg-muted">Likes</span>
                    </div>
                  </dl>
                  {account.bio && <p className="mt-2 max-w-md text-sm text-fg-muted leading-snug">{account.bio}</p>}
                  {!isOwnAccount && (
                    <button
                      type="button"
                      onClick={toggleFollow}
                      disabled={followBusy}
                      className={`mt-3 min-w-[132px] ${account.isFollowing ? btnSecondary : btnPrimary}`}
                    >
                      {followBusy && <Loader2 size={14} className="animate-spin" />}
                      {account.isFollowing ? 'Following' : 'Follow'}
                    </button>
                  )}
                </div>
              </section>

              <div className="border-t border-line pt-3">
                <h3 className="px-4 pb-2 text-sm font-extrabold sm:px-4">
                  Videos <span className="text-fg-faint font-semibold">{account.videoCount}</span>
                </h3>
                {videos.length === 0 ? (
                  <EmptyState icon={<Film size={26} />} title="No videos yet" hint="Videos this creator uploads will show up here." />
                ) : (
                  <VideoGrid videos={videos} onOpen={setPreviewVideo} />
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {previewVideo && (
        <PreviewFrame onClose={() => setPreviewVideo(null)}>
          <VideoCard video={previewVideo} active />
        </PreviewFrame>
      )}
    </div>
  );
}
