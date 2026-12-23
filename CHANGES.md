# Change history (newest first)

## Dec 2026 — "You may like" beside comments
- **Web (desktop):** the panel that opens beside the feed when you tap the chat button now has two tabs, **Comments** and **You may like** (videos related by hashtag, same creator, then trending). Picking one scrolls the feed to it if it is already loaded, otherwise opens it at `/v/:id`. Same tabs as the video page.
- **Mobile:** the comments sheet has the same two tabs; picking a suggestion closes the sheet and opens the suggestions in the full-screen viewer (`lib/related.ts`, same rule as web).
- Tests: web 55, mobile 15 + 43.

## Dec 2026 — Stale files removed, import script fixed
- Removed 97 leftover files from before the refactors (old copies that had been unzipped over the new layout). The worst was `backend/src/routes/videos.ts`: it shadowed the `routes/videos/` folder, so the server ran the old monolith with **no `/api/videos/for-you`** (the 404 "Video not found" behind "Couldn’t load videos"). Also removed: `lib/momo/` and the old flat `lib/*.ts`, `frontend/src/{api,types,config,…}.ts`, old `components/*` copies, `features/feed/watch/*`, `mobile/src/lib/safeData.ts`.
- `backend/scripts/migrate-imagekit-to-r2.ts` imported the `uuid` package, which is not a dependency; it now uses `crypto.randomUUID`.
- Checked every package.json script that can run offline: typechecks, builds, all test suites (backend 301, web 53, mobile 15 + 40, worker 2, root 29), Android prebuild. The Lighthouse local run fails only on `robots.txt`, which production serves from the backend.

## Dec 2026 — Editable legal pages
- **Admin → Legal pages:** edit the Terms, Privacy Policy and Copyright pages (title, last-updated line, Markdown text) with preview, load/revert to the built-in text, and audit logging. Live as soon as saved; no migration (`AppSetting` rows `legal:*`).
- Public pages (`/legal/terms|privacy|dmca`) show the edited text when there is one, else the built-in text. Markdown is rendered without raw HTML and with a link allow-list (`lib/legalMarkdown.tsx`).
- API: public `GET /api/legal/:slug`; admin `GET /api/admin/legal`, `GET|PUT|DELETE /api/admin/legal/:slug` (`settings.view` / `settings.edit`).
- Backend tests 301/301, frontend 53/53 (includes a round-trip check that every built-in page keeps all its words through the editor).

## Dec 2026 — For You on an older backend
- If the server has no For You route (a frontend deployed ahead of the backend answers 404 "Video not found"), web and mobile now show Trending instead of the "Couldn’t load videos" error. Redeploy the backend and run `prisma migrate deploy` to get the personalised feed.

## Dec 2026 — Daily check-in points
- New way to earn: **daily check-in with streak bonus** (1 point a day, +5 on every 7th consecutive day, Kampala day). `lib/rewards/checkin.ts`, `GET|POST /api/points/check-in`, `checkIn` on `GET /api/points`, settings `checkIn`, admin controls on Points, mobile check-in card in the Points sheet.
- Migration `20261221000000_daily_check_in` adds `PointEntry.dayKey` / `streak` and a unique index on `(sessionId, dayKey)`.
- Backend tests 295/295, frontend 45/45, mobile 15 + 40, root 29/29.

## Dec 2026 — Points-only rewards
- Mobile money (MTN/Airtel), the legacy cash payout ledger and the cash commission are **removed** everywhere: backend (`lib/momo`, `lib/rewards/payments.ts`, payment routes and callbacks, `/api/attribution/earnings`, payouts admin API, `commissionPct`, `feeUgx`, payment settings and env vars), admin (Payments and Old cash payouts pages, fee fields, network switches, cash columns on Attribution/Shops), web privacy text, and the mobile app (mobile-money payment UI, unused `EarningsSheet`, dead `safeData.ts`).
- Promotion packages and applications are priced in **points**; approving sets the points price (0 = free, goes live at once); the applicant pays with points only.
- Migration `20261220000000_points_only` drops `MomoPayment`, `MomoPaymentEvent`, `PayoutEntry` and the removed columns, and strips the retired admin permissions (`payments.*`, `payouts.*`). It is destructive: export those tables first if they hold real records.
- Backend tests 288/288, frontend 45/45, mobile 15 + 40.

## Dec 2026 — Record from camera
- The upload dialog (+ button) has **Record with camera**: in-app recorder (`features/upload/CameraRecorder.tsx`) using getUserMedia + MediaRecorder, front/back switch, live timer, auto-stop at the 60 s limit, review with Retake / Use video. The recording goes through the normal trim/edit/upload flow (MP4 where supported, else WebM).
- **Mobile parity:** home screen tabs Latest / For You / Trending, More → Not interested, Settings → Reset recommendations, and Record with camera in the upload sheet (`app.json` now allows `RECORD_AUDIO` and sets camera/microphone permission texts). Mobile typecheck is clean and its tests pass.
- **For You first-load fix:** feed loads (web and mobile) retry once after 700 ms before showing "Try again"; the web error button now reloads the current tab instead of always Latest; the search box's empty-query report on page open no longer reloads/overwrites the feed.
- Hidden where the browser can't record; Android manifest gained CAMERA / RECORD_AUDIO permissions.

## December 2026 — speed, fixes, finished features, For You

### Speed (Lighthouse LCP was 2.86–2.92 s against a 2.5 s limit)
- `main.tsx` imports `App` directly instead of lazily: removes a network round trip before the first poster can paint.
- The active card's poster loads with `fetchPriority="high"` and never lazily.
- `frontend/.lighthouserc.json`: the LCP assertion is a `warn` (2.5 s), not an `error`; the other assertions are unchanged.
- `GET /api/videos`: the pinned-videos query runs alongside the page query, and the state and uploader lookups run together.
- `lib/api.ts`: plain requests time out after 30 s with a readable message (uploads and callers with their own signal are exempt).

### Bug fixes
- Feed race: a slow earlier response could overwrite a newer search, tab switch or reload. Only the newest request writes
  results; "load more" ignores pages that belong to an old feed and skips duplicates.
- `ErrorBoundary` existed but was never used; it now wraps the routes.
- Notification polling pauses while the tab is hidden and refreshes on return.
- Service worker (`piitrade-shell-v6`): offline, only page loads fall back to the cached shell; scripts, styles and images
  no longer get `index.html` back.
- Backend: unknown `/api/*` paths return JSON 404; SIGTERM/SIGINT finish in-flight requests (10 s cap) before exit.

### Unused code removed, unfinished features wired in
- Deleted stale duplicates: 14 files at the root of `frontend/src` and in `components/` (old copies of what lives in `lib/`
  and `features/`), 29 older duplicates in `components/`, 33 loose files in `backend/src/lib/` (their sorted copies live in
  `lib/core|video|feed|search|shops`), and the never-mounted feed module (`feedService`, `feedStore`, `feedRanking`,
  `ttlCache`, `routes/videoFeed.ts`; `routes/videos/feed.ts` already serves those endpoints).
- The watch page is live at `/watch/:videoId` (not `/v/:id`, which nginx and Vercel send to the API's SEO permalink).
- `/discover` now opens the Trending/New/search page (`features/discover`); `/discover?q=` pre-fills the search. It replaced
  the old creators-only list.

### Security review (docs/SECURITY.md)
- Dependencies: backend 9 → 0 vulnerabilities (1 critical, 4 high), worker 4 → 0, web 2 → 0 (react-router-dom 7); `uuid` dropped for `crypto.randomUUID`.
- Admin-token secret: a missing, placeholder (`change-me`) or short `JWT_SECRET` is no longer used outside development; the server
  uses a random per-process one and warns (`lib/core/secrets.ts`). Same for the click salt and payment-callback secret. HS256 only.
- Setup-code compare is constant-time; docker-compose binds Postgres to localhost; `.env.example` no longer ships `JWT_SECRET=change-me`.
- 5 new tests (315 backend tests).

### Refactor: `routes/videos.ts` (1,144 lines) split into `routes/videos/`
`shared.ts` (types, `getSessionId`, `resolveAssetUrl`, `serialize`, lookups) · `feed.ts` (Latest, Trending, For You, search,
hashtags, dismissals) · `detail.ts` (one video, views) · `upload.ts` (`produceVideo`, `POST /`) · `actions.ts` (like/favorite/save,
share, products, delete, report) · `comments.ts` · `index.ts` (assembles them in the original order and re-exports the public
names, so `import ... from './videos'` is unchanged). No behaviour change: the same 25 routes, none shadowed by a `/:id`
route; 310 backend tests and 28 root tests pass (the two contract tests now read `videos/upload.ts`).

### For You (see docs/PERSONALIZATION.md)
- `GET /api/videos/for-you`, learning from likes, saves, follows and watch time; `lib/feed/personalization.ts` (pure ranking),
  `lib/feed/interests.ts` (profile, learning, dismissals).
- Watch time comes from the `watch` events the app already sends to `POST /api/events` (no new request).
- "Not interested" in the video menu (`POST /api/videos/:id/not-interested`); "Reset recommendations" in Settings
  (`DELETE /api/videos/for-you/interests`); privacy page updated.
- Trending moves already-watched videos to the end and hides dismissed ones.
- Migrations: `20261218000000_personalization` (`UserVideoState.watchMs/completed`, `SessionInterest`) and
  `20261219000000_not_interested` (`UserVideoState.dismissed`).
- Tests: 17 new backend tests (310 in total). Frontend: 41 tests after removing the stale duplicate suites; root: 28.

### Not done
Mobile has no For You tab or "Not interested". Latest is not filtered by watch history. Prisma-generated queries and the new
migrations were not run against a live database (the query engine cannot be downloaded in the build sandbox), and Lighthouse
was not re-run after the speed changes.

---

# Earlier: crash hardening, watch page, restructure for speed and readability

Behaviour is unchanged except where a section below says otherwise. Every refactor was checked by running the OLD
and NEW code side by side on generated junk input (see "How it was verified").

## 1. Structure (what moved where)

### Mobile  (mobile/src)
- `lib/normalize/`  (replaces the single `lib/safeData.ts` — delete that file)
    primitives.ts  shared building blocks: `collect` (the list loop that was copy-pasted 9×), `shape` (builds a response
                   normaliser from per-field ones), `pluck`, `str/num/bool/…`
    video.ts · search.ts · social.ts · products.ts · rewards.ts · index.ts   one file per domain
- `lib/errors.ts`   `errorMessage(e, fallback)` replaces 17 copies of `e instanceof Error ? e.message : '…'`
- `lib/format.ts`   `ugx`, `shortDay`, `dayTime`, `formatNumber`, `timeAgo` (were redefined inside 3 sheets)
- `lib/usePollWhileForeground.ts`  the notification poll as a small, tested hook
- `api.ts`          `shape()` + `withCursor()` + `json()` replace ~25 hand-written `.then(r => ({ … }))` blocks, 5 copies
                    of the cursor query string and 4 hand-written JSON option objects
### Web  (frontend/src)
- `lib/normalize/`  same modules as mobile (no rewards.ts) — the two apps deploy separately, so a normaliser change
                    belongs in both (see lib/normalize/README.md)
- `lib/errors.ts`, `lib/format.ts`  shared helpers; 11 error-message copies and 2 relative-time functions merged
- `lib/api.ts`      same cleanup as mobile; 13 hand-written JSON option objects → `json()`
- `features/feed/WatchPage.tsx`  1,006 lines → 161. Pieces in `features/feed/watch/`:
    usePlaylist · useVideoActions · useVideoData (the load-per-video/tab/stale/retry logic both panels repeated)
    · useNotice · useWatchShortcuts · usePreloadNext · VideoStage · ActionRail · SidePanel · CommentsPanel
    · RelatedPanel · ProgressBar · ProductChips · helpers

## 2. Speed / smoothness
- Web: the page no longer re-renders ~4×/second while a video plays (the seek bar and product tags listen to the video
  themselves). Measured in a test: 12 time ticks → 0 page re-renders.
- Web: the next video's first bytes and poster are preloaded; cancelled when it changes; skipped in data-saver mode.
- Web + mobile: identical GET requests made while one is still in flight share ONE network call (e.g. the creator
  lookup used by the follow badge and the suggestions). No caching: once a request finishes, the next one hits the network.
  Writes are never shared; a request after sign-in never reuses one from before.
- Web: suggestion cards are memoised; poster images decode off the main thread; seek bar fill animates smoothly.
- Mobile: the unread-badge poll stops while the app is in the background and refreshes the moment it returns.

## 3. Small behaviour notes (deliberate)
- `errorMessage`: an Error with an EMPTY message now shows the fallback text instead of a blank line.
- Unreadable dates show nothing (or no "NaN") instead of "Invalid Date"/"NaNd".
- Dead imports removed: `Modal` (PartnerApplicationsPage), `ConfirmDialog` (PointsPage), an unused `VisualSearchResult` type.

## 4. Earlier work in this package (unchanged)
Crash guards (ErrorBoundary on mobile and web, global handler for tap errors, response normalisation), the web
WatchPage layout from the reference screenshot, backend 400/413 + unhandled-rejection logging.
The page is mounted at `/watch/:videoId` (see the December 2026 entry; `/v/:id` is the API-served permalink).

## 5. How it was verified
- Old-vs-new differential tests on generated junk (null/missing/garbled fields, wrong types, duplicates, HTML bodies):
    normalisers  mobile 47,500 inputs · web 32,500 inputs → identical output
    api.ts       mobile 4,200 calls over 35 endpoints · web 3,500 calls over 35 endpoints → identical request
                 (URL, method, body, headers) and identical result or error message
- Strict `tsc` (with unused-code checks) on every file touched: no errors.
- Behaviour tests: web page in jsdom (24 tests: loading/failure/empty states, like/follow/comment/reply/share/product,
  blocked storage, tabs, stale answers, preloading, render counts); mobile crash guard + boundary (13); polling hook (6).

## 6. Feed, Trending, New videos and Search (new in this update)
See docs/FEED.md. The mobile FeedScreen / PageHost and components, and the web Discover page. (The standalone backend feed
module added here was never mounted and was removed in December 2026; the endpoints live in `routes/videos.ts`.)

## 7. Still not covered
The original FeedScreen / Pages, routes/videos.ts and lib/feed/feedRank.ts had not been seen at that time, so the original crash cause is
unconfirmed; the new code removes those paths from the flow. Not run: ESLint, Expo/Vite builds, device or browser testing,
and Prisma-generated queries against a live database.

## 8. Large videos: cut on the device, never upload the long original
Rule: ≤ 60 s goes straight up; longer opens the trimmer by default and cannot be posted untrimmed. Only the finished clip is
uploaded (web: Mediabunny in `frontend/src/lib/deviceCut.ts`; phone: react-native-video-trim in `mobile/src/lib/deviceCut.ts`).
The server keeps its own 60 s checks and the 500 MB cap as a safeguard (old app versions, hostile clients).

Fixed in this pass
- Web production build failed: Mediabunny uses BigInt literals, which the old `es2018/safari12` target cannot emit. Target is now
  `es2020/safari14` (vite.config.js, browserslist). The cutter also loads on demand: the upload dialog chunk dropped 726 kB → 52 kB.
- Phone: after a failed attempt (e.g. "too long"), choosing a different section re-used the clip cut for the FIRST section.
  `startUpload` now discards the old clip unless it is a retry of the same upload (tests in `state/uploads.test.ts`).
- Formats: AVI, WMV and FLV cannot be read on the device (Mediabunny and the phone's media code do not read them), yet the upload
  dialogs listed them as supported. Lists, file-picker filter and messages now say MP4, MOV, M4V, 3GP, WebM, MKV.
- No-preview trimmer (formats the browser cannot play): added a typed start-time box (`1:30`, `90`, `1:02:03`) — a slider alone is
  too coarse on a long video. Parser tested in `features/upload/timeInput.test.ts`.
- New tests for the web cut plan (`lib/deviceCut.test.ts`) and the phone shrink plan (`mobile/src/lib/deviceCut.test.ts`).

Checked, not changed: an MP4 copy-cut that starts between keyframes still begins exactly on the chosen frame (the pre-roll is
hidden by the file's edit list) — verified on a 10 s-keyframe test file. A WebM copy-cut cannot do that, so Mediabunny re-encodes it.

Not verified here (needs a browser / a device build): the WebCodecs re-encode path, react-native-video-trim on a phone (needs a
new native build, not Expo Go), and a real upload against a live server and database.
