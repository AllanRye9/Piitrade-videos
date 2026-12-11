import React, { lazy, Suspense } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import './styles/index.css';

const App = lazy(() => import('./App'));
const ProfilePage = lazy(() => import('./features/account/ProfilePage'));
const AccountPage = lazy(() => import('./features/account/AccountPage'));
const DiscoverPage = lazy(() => import('./features/feed/DiscoverPage'));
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
    </BrowserRouter>
  </React.StrictMode>
);
