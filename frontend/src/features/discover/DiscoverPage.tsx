import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { api } from '../../lib/api';
import type { TrendingHashtag } from '../../lib/types';
import { useDebounced } from '../../lib/useDebounced';
import { usePagedVideos } from '../../lib/usePagedVideos';
import SearchResults from './SearchResults';
import { PagedVideoGrid } from './VideoGrid';

type Tab = 'trending' | 'new';
const SEARCH_DELAY_MS = 350;

/** Trending hashtags, loaded once; if they cannot load the chips are simply not shown. */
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

/** The Trending tab. It loads when Discover opens. */
function TrendingTab() {
  const list = usePagedVideos(async () => ({ videos: (await api.getTrendingVideos()).videos }), 'trending');
  return <PagedVideoGrid list={list} emptyText="Nothing is trending yet." />;
}

/** The New videos tab. It is mounted only once someone opens it, so it costs nothing until then. */
function NewTab() {
  const list = usePagedVideos((cursor) => api.listVideos(cursor), 'new');
  return <PagedVideoGrid list={list} emptyText="No videos yet." />;
}

/** Search, the Trending and New videos tabs, and trending hashtags. A hashtag chip searches for that tag. */
export default function DiscoverPage({ initialQuery = '' }: { initialQuery?: string }) {
  const [text, setText] = useState(initialQuery);
  const query = useDebounced(text.trim(), SEARCH_DELAY_MS);
  const [tab, setTab] = useState<Tab>('trending');
  const [visited, setVisited] = useState<Record<Tab, boolean>>({ trending: true, new: false });
  const hashtags = useTrendingHashtags();
  // Emptying the box goes straight back to browsing; the delay applies only while typing.
  const searching = query.length > 0 && text.trim().length > 0;

  const select = (next: Tab) => {
    setTab(next);
    setVisited((v) => ({ ...v, [next]: true }));
  };

  return (
    <div className="min-h-[100dvh] bg-black text-white">
      <div className="sticky top-0 z-10 border-b border-white/10 bg-black/95 px-4 pt-4 backdrop-blur">
        <h1 className="sr-only">Discover</h1>
        <div className="mx-auto flex max-w-3xl items-center gap-2 rounded-full bg-white/10 px-4 py-2.5">
          <Search size={18} className="text-white/50" />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={80}
            placeholder="Search videos, creators and hashtags"
            aria-label="Search"
            autoCapitalize="none"
            autoCorrect="off"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-white outline-none placeholder:text-white/40"
          />
          {text.length > 0 && (
            <button type="button" onClick={() => setText('')} aria-label="Clear search" className="text-white/60 hover:text-white">
              <X size={18} />
            </button>
          )}
        </div>
        {!searching && (
          <div role="tablist" aria-label="Discover" className="mx-auto mt-2 flex max-w-3xl">
            {(
              [
                ['trending', 'Trending'],
                ['new', 'New videos'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => select(key)}
                className={`flex-1 border-b-2 py-3 text-[15px] font-semibold transition-colors ${tab === key ? 'border-white text-white' : 'border-transparent text-white/50 hover:text-white/80'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      <main className="mx-auto max-w-5xl">
        {searching ? (
          <SearchResults key={query} query={query} />
        ) : (
          <>
            {hashtags.length > 0 && (
              <ul className="flex gap-2 overflow-x-auto px-4 py-3" aria-label="Trending hashtags">
                {hashtags.map((h) => (
                  <li key={h.tag} className="shrink-0">
                    <button type="button" onClick={() => setText(`#${h.tag}`)} aria-label={`Hashtag ${h.tag}`} className="rounded-full bg-white/10 px-3 py-1.5 text-sm font-semibold hover:bg-white/20">
                      #{h.tag}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div role="tabpanel" className={tab === 'trending' ? undefined : 'hidden'}>
              <TrendingTab />
            </div>
            {visited.new && (
              <div role="tabpanel" className={tab === 'new' ? undefined : 'hidden'}>
                <NewTab />
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/** Router glue: /discover opens browsing; /discover?q=shoes opens with that search already typed. */
export function DiscoverRoute() {
  const [params] = useSearchParams();
  return <DiscoverPage initialQuery={(params.get('q') ?? '').slice(0, 80)} />;
}
