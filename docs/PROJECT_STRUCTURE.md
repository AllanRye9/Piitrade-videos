# Project structure

Top-level folders are `frontend/`, `backend/`, `mobile/`, `worker/`, `tests/`, `docs/`, `scripts/` —
Dockerfiles, CI and `deploy.sh` depend on them. Only the inside of `src/` was reorganised, by feature, with no change in
behaviour (every test, typecheck and build gave the same result before and after).

## backend/src
| Folder | Holds |
|---|---|
| `index.ts`, `db.ts`, `paths.ts` | server start-up (middleware, routers, graceful shutdown), Prisma client, upload paths |
| `lib/core/` | cross-cutting helpers: `httpError`, `cors`, `cursor`, `pagination`, `money`, `email`, `auth`, `permissions`, `audit`, `settings`, `r2`, `image` |
| `lib/video/` | `videoTranscode`, `videoLimits`, `videoStandard` (frame size/fps/bitrate rules + probing), `videoEdit` (edit spec + ffmpeg graph), `keyframes`, `thumbnail`, `audioMix`, `jobs` |
| `lib/feed/` | `feedRank` (shared trending score), `personalization` (For You ranking, pure), `interests` (per-session taste profile, watch learning, "Not interested"), `guardrail`, `hashtags` |
| `lib/search/` | `aiSearch`, `searchSites`, `marketplace`, `piitrade`, `listingSpec`, `phash`, `frameSearch` |
| `lib/shops/` | `sites`, `partners`, `attribution`, `shoppable`, `videoProducts`, `embedOrigins`, `embedPages` (permalink/embed pages, SEO) |
| `lib/rewards/` | points, promotions (bought with points only) and background jobs. There is no payment or cash-payout code |
| `lib/uploads/` | resumable upload staging |
| `routes/`, `routes/admin/`, `middleware/` | HTTP layer. `routes/videos/` is `/api/videos`, one file per concern (`feed`, `detail`, `upload`, `actions`, `comments`, shared helpers in `shared`, assembled in `index`; order matters, see `index.ts`); watch events arrive at `routes/events.ts` |

`prisma/` holds `schema.prisma` and `migrations/` (applied with `prisma migrate deploy`).

## frontend/src
| Folder | Holds |
|---|---|
| `lib/` | `api` (all requests, 30 s timeout), `apiBase`, `config`, `siteConfig`, `types`, `normalize/` (defensive response parsing), `errors`, `format`, `analytics`, `visitTracking`, `soundPreference`, `chunkUpload`, `deviceCut`, `frameStandard`, `usePagedVideos`, `useDebounced` |
| `features/feed/` | `VideoCard`, `VideoFeed`, `VideoMoreSheet`, `VideoPermalinkPage`, `WatchPage` + `WatchRoute` + `watch/` (hooks and panels), `HashtagPage`, `CommentModal`, `DesktopCommentsPanel`, `GuestNudge`, `guestPrompt`, `videoWatermark` |
| `features/discover/` | `DiscoverPage` (Trending/New tabs, search, hashtags), `VideoGrid`, `SearchResults` |
| `features/upload/` | `UploadModal`, `CameraRecorder`, `UploadStatus`, `VideoTrimmer`, `VideoEditor`, `editModel`, `timeInput`, `AudioPanel`, `uploadManager`, `useAudioSync` |
| `features/search/` | `SearchResultsPanel`, `CropOverlay` |
| `features/products/` | `ProductsPanel`, `ProductsEditor`, `ProductChips`, `SavedItemsPanel`, `productLogic` |
| `features/account/` | `AccountPage`, `ProfilePage`, `ProfileSettings` (incl. "Reset recommendations"), `AuthGate`, `SignInDialog`, `NotificationsPanel`, `PartnersPage`, `profileStore`, `profileActivity` |
| `components/` | shared chrome: `TopBar` (Latest / Trending / For You), `AppNav`, `Avatar`, `SiteBanners`, `AppDownloadPopup`, `VisitTracker`, `ErrorBoundary`, `ui`, `legal/` (built-in text; `LegalPage` swaps in the admin's edited version) |
| `admin/` | admin dashboard |

Routes (`main.tsx`): `/` feed, `/discover`, `/watch/:videoId`, `/v/:id` (permalink; in production the API serves it), `/tag/:tag`,
`/u/:handle`, `/profile`, `/partners`, `/legal/*`, `/reset-password`, and the admin app at `/const/admin/*`. The home route is bundled with the entry; the rest load on demand.

`main.tsx`, `App.tsx`, `styles/` and `test/setup.ts` stay where `index.html`/Vite expect them. Tests sit beside the code
they test (`*.test.ts[x]`), plus `frontend/test/*.test.mjs` (plain Node, importing by explicit `.ts` path).

## mobile/src
Organised as `components/`, `sheets/`, `screens/`, `state/`, `lib/` (with `lib/normalize/`), plus `api.ts`, `config.ts`.
The mobile app has no For You tab or "Not interested" yet; it can call the same endpoints.

## Things that must stay in step across folders
`tests/` fails when they drift: `mobile/src/lib/editModel.ts` ≡ `frontend/src/features/upload/editModel.ts` (byte-identical),
the frame-standard numbers (backend ↔ web), the editor limits and look presets (backend ↔ both apps), the upload limit,
and the web/mobile display-fit rule (`frameFit`).
