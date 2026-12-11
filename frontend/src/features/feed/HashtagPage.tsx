import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Video } from '../../lib/types';
import { api } from '../../lib/api';
import VideoCard from './VideoCard';
import { Hash, Loader2, Film } from 'lucide-react';
import { PageHeader, EmptyState, StatusLine, TileGridSkeleton, VideoGrid, PreviewFrame, btnSecondary } from '../../components/ui';

export default function HashtagPage() {
  const { tag } = useParams<{ tag: string }>();
  const [videos, setVideos] = useState<Video[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewVideo, setPreviewVideo] = useState<Video | null>(null);

  useEffect(() => {
    if (!tag) return;
    setLoading(true);
    setError(null);
    api
      .getHashtagVideos(tag)
      .then((res) => {
        setVideos(res.videos);
        setNextCursor(res.nextCursor);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load these videos'))
      .finally(() => setLoading(false));
  }, [tag]);

  function loadMore() {
    if (!tag || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    api
      .getHashtagVideos(tag, nextCursor)
      .then((res) => {
        setVideos((prev) => [...prev, ...res.videos]);
        setNextCursor(res.nextCursor);
      })
      .catch(() => {})
      .finally(() => setLoadingMore(false));
  }

  return (
    <div className="h-dvh w-full bg-canvas text-fg flex flex-col overflow-hidden">
      <PageHeader
        to="/discover"
        backLabel="Back to discover"
        title={
          <span className="flex items-center gap-1.5">
            <Hash size={18} className="text-brand-amber" />
            {tag}
          </span>
        }
      />

      <div className="flex-1 overflow-y-auto themed-scroll">
        <div className="mx-auto w-full max-w-5xl pt-3">
          {loading && <TileGridSkeleton />}
          {!loading && error && <StatusLine tone="error">{error}</StatusLine>}
          {!loading && !error && videos.length === 0 && (
            <EmptyState icon={<Film size={26} />} title={`No videos with #${tag} yet`} hint="Add this hashtag to your next upload to start it." />
          )}
          {!loading && !error && videos.length > 0 && (
            <>
              <VideoGrid videos={videos} onOpen={setPreviewVideo} />
              {nextCursor && (
                <div className="flex justify-center pb-8">
                  <button type="button" onClick={loadMore} disabled={loadingMore} className={btnSecondary}>
                    {loadingMore && <Loader2 size={14} className="animate-spin" />}
                    Load more
                  </button>
                </div>
              )}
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
