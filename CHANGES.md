# Piitrade — crash hardening, watch page, restructure for speed and readability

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
Mount the page with:  <Route path="/v/:videoId" element={<WatchRoute />} />

## 5. How it was verified
- Old-vs-new differential tests on generated junk (null/missing/garbled fields, wrong types, duplicates, HTML bodies):
    normalisers  mobile 47,500 inputs · web 32,500 inputs → identical output
    api.ts       mobile 4,200 calls over 35 endpoints · web 3,500 calls over 35 endpoints → identical request
                 (URL, method, body, headers) and identical result or error message
- Strict `tsc` (with unused-code checks) on every file touched: no errors.
- Behaviour tests: web page in jsdom (24 tests: loading/failure/empty states, like/follow/comment/reply/share/product,
  blocked storage, tabs, stale answers, preloading, render counts); mobile crash guard + boundary (13); polling hook (6).

## 6. Feed, Trending, New videos and Search (new in this update)
See docs/FEED.md. New backend feed modules (ranking, store, service, cache, router), the mobile FeedScreen / PageHost and
components, and the web Discover page. One connection is yours to make: pass your existing video serializer to
`createVideoFeedRouter` (docs/FEED.md, section "What you have to connect").

## 7. Still not covered
The original FeedScreen / Pages, routes/videos.ts and lib/feed/feedRank.ts were never seen, so the original crash cause is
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
