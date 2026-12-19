import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import './styles/index.css';
import VisitTracker from './components/VisitTracker';
import ErrorBoundary from './components/ErrorBoundary';
// The home feed is the page Lighthouse (and most visitors) land on, so it is bundled with the entry instead of lazy-loaded:
// a lazy App chunk adds a full extra network round trip (entry -> App chunk -> its imports) before the first poster can paint.
import App from './App';

const SITE_TITLE = 'Piitrade Videos — Discover Products Through Video';
const SITE_DESCRIPTION = 'Discover short videos from the Piitrade marketplace, see products in action, and find listings on piitrade.com.';

function RouteSeo() {
  const { pathname } = useLocation();

  useEffect(() => {
    const path = pathname.replace(/\/+$/, '') || '/';
    const decodedSegment = (index: number) => {
      const segment = path.split('/')[index] ?? '';
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    };
    const route = path.match(/^\/(u|tag)\/([^/]+)$/);
    const page = path === '/' ? [SITE_TITLE, SITE_DESCRIPTION] :
      path === '/discover' ? ['Discover Videos | Piitrade Videos', 'Explore videos from Piitrade creators and discover products featured in real clips.'] :
      path === '/partners' ? ['Partner with Piitrade Videos', 'Connect your shop with Piitrade Videos and help viewers discover your products.'] :
      path === '/legal/terms' ? ['Terms of Service | Piitrade Videos', 'Read the terms for using Piitrade Videos.'] :
      path === '/legal/privacy' ? ['Privacy Policy | Piitrade Videos', 'Learn how Piitrade Videos handles account, video, and activity data.'] :
      path === '/legal/dmca' ? ['Copyright | Piitrade Videos', 'Learn how to report copyright concerns about content on Piitrade Videos.'] :
      path === '/profile' || path === '/reset-password' || path.startsWith('/const/admin') || path.startsWith('/admin') ? null :
      route?.[1] === 'u' ? [`Videos by @${decodedSegment(2)} | Piitrade Videos`, `Watch videos shared by @${decodedSegment(2)} on Piitrade Videos.`] :
      route?.[1] === 'tag' ? [`Videos tagged #${decodedSegment(2)} | Piitrade Videos`, `Discover Piitrade Videos tagged ${decodedSegment(2)}.`] :
      path.startsWith('/v/') || path.startsWith('/watch/') ? ['Watch a video | Piitrade Videos', SITE_DESCRIPTION] :
      [SITE_TITLE, SITE_DESCRIPTION];

    document.title = page?.[0] ?? 'Piitrade Videos';
    const ensureMeta = (attribute: 'name' | 'property', key: string, value: string) => {
      let tag = document.head.querySelector<HTMLMetaElement>(`meta[${attribute}="${key}"]`);
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute(attribute, key);
        document.head.appendChild(tag);
      }
      tag.content = value;
    };

    if (!page) {
      ensureMeta('name', 'robots', 'noindex,nofollow');
      document.head.querySelector('link[rel="canonical"]')?.remove();
      return;
    }

    const description = page[1];
    const canonical = `https://videos.piitrade.com${path === '/' ? '/' : path}`;
    ensureMeta('name', 'description', description);
    ensureMeta('name', 'robots', 'index,follow,max-image-preview:large');
    ensureMeta('property', 'og:type', 'website');
    ensureMeta('property', 'og:site_name', 'Piitrade Videos');
    ensureMeta('property', 'og:title', page[0]);
    ensureMeta('property', 'og:description', description);
    ensureMeta('property', 'og:url', canonical);
    ensureMeta('name', 'twitter:card', 'summary');
    ensureMeta('name', 'twitter:title', page[0]);
    ensureMeta('name', 'twitter:description', description);
    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'canonical';
      document.head.appendChild(link);
    }
    link.href = canonical;
  }, [pathname]);

  return null;
}

const ProfilePage = lazy(() => import('./features/account/ProfilePage'));
const AccountPage = lazy(() => import('./features/account/AccountPage'));
const DiscoverPage = lazy(() => import('./features/discover/DiscoverPage').then((m) => ({ default: m.DiscoverRoute })));
const WatchRoute = lazy(() => import('./features/feed/WatchRoute'));
const VideoPermalinkPage = lazy(() => import('./features/feed/VideoPermalinkPage'));
const HashtagPage = lazy(() => import('./features/feed/HashtagPage'));
const AuthGate = lazy(() => import('./features/account/AuthGate'));
const SignInDialog = lazy(() => import('./features/account/SignInDialog'));
const PartnersPage = lazy(() => import('./features/account/PartnersPage'));
const TermsPage = lazy(() => import('./components/legal/TermsPage'));
const PrivacyPage = lazy(() => import('./components/legal/PrivacyPage'));
const DmcaPage = lazy(() => import('./components/legal/DmcaPage'));
const AdminApp = lazy(() => import('./admin/AdminApp'));

// Register the app-shell service worker (see public/sw.js) — narrow in
// scope (shell only, never /api or /uploads) so it can't ever serve
// stale video data. Guarded for browsers without SW support rather
// than assumed, since the app must keep working there too.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Non-fatal — the app works fully without offline/installable
      // support, it just loses that enhancement on this browser.
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <RouteSeo />
      <VisitTracker />
      <ErrorBoundary>
      <Suspense fallback={<div className="min-h-dvh bg-canvas" role="status" aria-label="Loading page" />}>
        <Routes>
          {/* Admin dashboard. Owns its own auth provider, so the consumer app
              never loads or calls anything admin-related. The old /admin
              URLs keep working by redirecting. */}
          <Route path="/const/admin/*" element={<AdminApp />} />
          <Route path="/admin/*" element={<Navigate to="/const/admin" replace />} />
          {/* Reachable unconditionally, authed or not — resetting a
              password is a valid thing to do even while already signed
              in on this particular browser (e.g. suspected compromise),
              and a person arriving from the emailed link is by
              definition not signed in here yet. */}
          <Route path="/reset-password" element={<AuthGate onAuthenticated={() => window.location.assign('/')} />} />
          {/* Legal pages — a prospective user can read these before signing up. */}
          {/* Shared video links (the mobile app's Share button points here) —
              anyone with the link can watch without an account; liking and
              commenting still need one, and the page says so. */}
          <Route path="/v/:id" element={<VideoPermalinkPage />} />
          {/* Full watch page: video, action rail, comments and related videos. Opened from the Discover grid. */}
          <Route path="/watch/:videoId" element={<WatchRoute />} />
          {/* Partner onboarding — public: a shop applies with its listing API and checks the result here. */}
          <Route path="/partners" element={<PartnersPage />} />
          <Route path="/legal/terms" element={<TermsPage />} />
          <Route path="/legal/privacy" element={<PrivacyPage />} />
          <Route path="/legal/dmca" element={<DmcaPage />} />
          {/* Everyone can watch without an account (the whole point is to send viewers on to Piitrade and its
              partners). Writes — like, comment, follow, upload — are refused by the server for guests with
              401 SIGN_IN_REQUIRED, and SignInDialog (below) turns that into a sign-in prompt. */}
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/discover" element={<DiscoverPage />} />
          <Route path="/u/:handle" element={<AccountPage />} />
          <Route path="/tag/:tag" element={<HashtagPage />} />
          <Route path="/*" element={<App />} />
        </Routes>
        <SignInDialog />
      </Suspense>
      </ErrorBoundary>
    </BrowserRouter>
  </React.StrictMode>
);
