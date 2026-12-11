import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { Video } from '../../lib/types';
import { api, getAccountEmail } from '../../lib/api';
import VideoCard from './VideoCard';
import { ArrowLeft } from 'lucide-react';

// The permalink a shared link actually points to (see VideoCard's
// handleShare). Deliberately reuses VideoCard as-is rather than a
// stripped-down player — a shared video should be exactly as
// interactive (like, comment, shop, re-share) as it is in the feed,
// not a lesser preview of it.
export default function VideoPermalinkPage() {
  const { id } = useParams<{ id: string }>();
  const [video, setVideo] = useState<Video | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const signedIn = !!getAccountEmail();

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    setError(null);
    api
      .getVideo(id)
      .then((res) => setVideo(res.video))
      .catch((err) => setError(err instanceof Error ? err.message : 'This video could not be found'))
      .finally(() => setLoading(false));
  }, [id]);

  return (
    <div className="h-dvh w-full bg-stage sm:bg-canvas flex items-center justify-center">
      {loading && <div className="skeleton h-full w-full sm:h-[94dvh] sm:max-h-[920px] sm:w-[440px] sm:rounded-card" role="status" aria-label="Loading video" />}
      {!loading && error && (
        <div className="text-center px-6">
          <p className="text-fg-muted text-sm mb-4">{error}</p>
          <Link to="/" className="inline-flex h-10 items-center rounded-full bg-brand-orange px-5 text-sm font-bold text-white">
            Go to the feed
          </Link>
        </div>
      )}
      {!loading && !error && video && (
        <div className="relative h-full w-full sm:h-[94dvh] sm:max-h-[920px] sm:w-[440px] bg-stage">
          <VideoCard video={video} active />
          {!signedIn && (
            <Link
              to="/"
              className="safe-top absolute top-3 right-16 z-10 rounded-full bg-black/55 backdrop-blur px-3.5 py-2 text-xs font-bold text-white"
            >
              Sign in to like &amp; comment
            </Link>
          )}
          <Link
            to="/"
            aria-label="Back to feed"
            className="tap-target safe-top absolute top-3 left-3 z-10 text-white bg-black/45 backdrop-blur rounded-full flex items-center justify-center"
          >
            <ArrowLeft size={20} />
          </Link>
        </div>
      )}
    </div>
  );
}
