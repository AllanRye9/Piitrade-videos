import { useNavigate, useParams } from 'react-router-dom';
import WatchPage from './WatchPage';

/**
 * Router glue for WatchPage, mounted at /watch/:videoId. It is deliberately NOT /v/:id: nginx and Vercel send /v/*
 * to the backend, which serves the shareable SEO permalink there, so the app could never be reached on that path.
 * Swiping to another video keeps the address bar in step (`/watch/:id`, replacing the history entry).
 */
export default function WatchRoute() {
  const { videoId } = useParams<{ videoId: string }>();
  const navigate = useNavigate();
  return (
    <WatchPage
      videoId={videoId}
      onOpenAccount={(handle) => navigate(`/u/${encodeURIComponent(handle)}`)}
      onVideoChange={(video) => {
        if (video.id !== videoId) navigate(`/watch/${encodeURIComponent(video.id)}`, { replace: true });
      }}
      onOpenTag={(tag) => navigate(`/tag/${encodeURIComponent(tag.replace(/^#/, ''))}`)}
      onClose={() => navigate('/')}
    />
  );
}
