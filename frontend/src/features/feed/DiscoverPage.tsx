import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { AccountSummary, TrendingHashtag } from '../../lib/types';
import { api } from '../../lib/api';
import Avatar from '../../components/Avatar';
import { Search, X, Film, Heart, Users, Hash } from 'lucide-react';
import { PageHeader, EmptyState, StatusLine, inputBase } from '../../components/ui';
import { compactCount } from '../../lib/format';

export default function DiscoverPage() {
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [trending, setTrending] = useState<TrendingHashtag[]>([]);

  function load(q: string) {
    setLoading(true);
    setError(null);
    api
      .discoverAccounts(q || undefined)
      .then((res) => setAccounts(res.accounts))
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not load accounts'))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    load('');
    api.getTrendingHashtags().then((res) => setTrending(res.hashtags)).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => load(query.trim()), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  return (
    <div className="h-dvh w-full bg-canvas text-fg flex flex-col overflow-hidden">
      <PageHeader title="Discover" />

      <div className="flex-1 overflow-y-auto themed-scroll">
        <div className="mx-auto w-full max-w-2xl">
          <div className="px-3 sm:px-4 pt-3 pb-3">
            <div className="relative">
              <Search size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-fg-faint" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search creators"
                autoComplete="off"
                inputMode="search"
                aria-label="Search creators"
                className={`${inputBase} pl-10 pr-10`}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center text-fg-muted"
                >
                  <X size={16} />
                </button>
              )}
            </div>
          </div>

          {trending.length > 0 && (
            <div className="px-3 sm:px-4 pb-4">
              <h2 className="pb-2 text-sm font-extrabold">Trending hashtags</h2>
              <div className="flex flex-wrap gap-2">
                {trending.map((h) => (
                  <Link
                    key={h.tag}
                    to={`/tag/${h.tag}`}
                    className="flex items-center gap-1 rounded-full bg-raised ring-1 ring-line px-3 py-1.5 text-[13px] font-semibold text-fg hover:bg-hover whitespace-nowrap"
                  >
                    <Hash size={13} className="text-brand-amber" />
                    {h.tag}
                    <span className="text-fg-faint font-medium">{compactCount(h.count)}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}

          <div className="px-3 sm:px-4 pb-8">
            <h2 className="pb-1 text-sm font-extrabold">Creators</h2>
            {loading && (
              <div className="flex flex-col gap-2 pt-1" aria-hidden="true">
                {Array.from({ length: 6 }, (_, i) => (
                  <div key={i} className="skeleton h-[68px] rounded-card" />
                ))}
              </div>
            )}
            {!loading && error && <StatusLine tone="error">{error}</StatusLine>}
            {!loading && !error && accounts.length === 0 && (
              <EmptyState icon={<Users size={26} />} title={query ? 'No creators found' : 'No creators yet'} hint={query ? 'Check the spelling or try a handle.' : 'Creators appear here once they upload.'} />
            )}
            {!loading && !error && accounts.length > 0 && (
              <div className="flex flex-col gap-1.5 pt-1">
                {accounts.map((a) => (
                  <Link key={a.handle} to={`/u/${a.handle}`} className="flex items-center gap-3 rounded-card bg-raised/60 ring-1 ring-line px-3 py-3 hover:bg-raised">
                    <Avatar src={a.avatar} size={46} alt={a.handle} />
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-bold truncate">{a.displayName || `@${a.handle}`}</p>
                      <p className="text-xs text-fg-faint truncate">@{a.handle}</p>
                    </div>
                    <div className="flex items-center gap-3 text-fg-muted text-xs font-semibold shrink-0">
                      <span className="flex items-center gap-1" title="Followers">
                        <Users size={13} /> {compactCount(a.followersCount)}
                      </span>
                      <span className="flex items-center gap-1" title="Videos">
                        <Film size={13} /> {compactCount(a.videoCount)}
                      </span>
                      <span className="hidden sm:flex items-center gap-1" title="Likes">
                        <Heart size={13} /> {compactCount(a.totalLikes)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
