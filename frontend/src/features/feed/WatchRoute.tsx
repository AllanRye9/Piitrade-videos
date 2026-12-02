import { useNavigate, useParams } from 'react-router-dom';
import WatchPage from './WatchPage';

/**
 * Router glue for WatchPage. Mount it on the video route, e.g.
 *   <Route path="/v/:videoId" element={<WatchRoute />} />
 * Swiping to another video keeps the address bar in step (`/v/:id`, replacing the history entry).
 */
export default function WatchRoute() {
  const { videoId } = useParams<{ videoId: string }>();
  const navigate = useNavigate();
  return (
    <WatchPage
      videoId={videoId}
      onOpenAccount={(handle) => navigate(`/u/${encodeURIComponent(handle)}`)}
      onVideoChange={(video) => {
        if (video.id !== videoId) navigate(`/v/${encodeURIComponent(video.id)}`, { replace: true });
      }}
      onClose={() => navigate('/')}
    />
  );
}
