import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { User } from 'lucide-react';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/errors';
import type { AccountSummary, Video } from '../../lib/types';
import { VideoGrid } from './VideoGrid';

interface State {
  status: 'loading' | 'ready' | 'error';
  videos: Video[];
  accounts: AccountSummary[];
  videosFailed: boolean;
  error: string | null;
}

/** Search results for `query`: matching creators above matching videos. Remount it (`key`) for a new query. */
export default function SearchResults({ query }: { query: string }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ status: 'loading', videos: [], accounts: [], videosFailed: false, error: null });

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading', videos: [], accounts: [], videosFailed: false, error: null });
    (async () => {
      // Videos and creators are asked together; if one fails the other is still shown.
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

  const retry = () => setAttempt((n) => n + 1);

  if (state.status === 'loading') return <p className="py-20 text-center text-sm text-white/50" aria-busy="true">Searching…</p>;
  if (state.status === 'error') {
    return (
      <div role="alert" className="flex flex-col items-center gap-3 py-20 text-center">
        <p className="text-lg font-semibold">Search failed</p>
        {state.error && <p className="max-w-sm text-sm text-white/60">{state.error}</p>}
        <button type="button" onClick={retry} className="rounded-full bg-white/10 px-5 py-2.5 text-sm font-semibold hover:bg-white/20">
          Try again
        </button>
      </div>
    );
  }
  const nothing = state.videos.length === 0 && state.accounts.length === 0 && !state.videosFailed;
  return (
    <div>
      {state.accounts.length > 0 && (
        <ul className="flex flex-wrap gap-2 px-4 py-3">
          {state.accounts.map((a) => (
            <li key={a.handle}>
              <Link to={`/u/${encodeURIComponent(a.handle)}`} className="flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold hover:bg-white/20">
                <User size={14} /> {a.displayName || `@${a.handle}`}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {state.videosFailed && (
        <button type="button" onClick={retry} className="mx-4 my-2 rounded-lg bg-white/10 px-4 py-2 text-sm text-white/70 hover:bg-white/20">
          Videos could not be loaded. Tap to retry.
        </button>
      )}
      {nothing ? <p className="py-20 text-center text-sm text-white/50">No results for “{query}”.</p> : <VideoGrid videos={state.videos} />}
    </div>
  );
}
