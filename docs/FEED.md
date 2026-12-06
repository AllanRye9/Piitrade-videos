# Feed, Trending, New videos and Search

These replace the code paths that were crashing, and are written to keep working when the server sends something
unexpected. Read "What you have to connect" first: one function has to be wired in by hand.

## What was added

### Backend (all new files; nothing existing is replaced)
| File | What it does |
|---|---|
| `lib/feed/feedRanking.ts` | Trending score = engagement × freshness × conversion factor (0.8–1.5×, 1× with no data) × location boost. Pure functions; never returns NaN. |
| `lib/feed/feedStore.ts` | All database reads for the public lists (Prisma). Every query has `hidden: false`. Includes the one hand-written SQL (trending hashtags). |
| `lib/feed/feedService.ts` | Paging with a safe cursor, trending with a 30 s shared cache, search ordering, input clean-up. |
| `lib/feed/ttlCache.ts` | Short-lived cache that runs one lookup for a burst of requests and serves the older answer if the database fails. |
| `routes/videoFeed.ts` | `GET /` (Latest), `/trending`, `/search`, `/hashtag/:tag`, `/hashtags/trending`. Passes every other request on untouched. |

`lib/feed/feedRank.ts` and `routes/videos.ts` are NOT modified: other routes import from them (e.g. `getSessionId`),
and `videos.ts` also holds upload, likes, comments and products.

### Mobile (`mobile/src`) — these two files REPLACE yours
`screens/FeedScreen.tsx`, `screens/Pages.tsx` (`PageHost`: Discover, account, hashtag, single video, viewer), plus
`components/{FeedItem,VerticalFeed,VideoGrid,PagedGrid,PageHeader,VideoPlayerView}.tsx` and
`lib/{usePagedVideos,useDebounced,useAppIsActive,videoProducts,videoLinks}.ts`, `screens/pages/*`.

### Web (`frontend/src`)
`features/discover/DiscoverPage.tsx` (+ `VideoGrid`, `SearchResults`), `lib/usePagedVideos.ts`, `lib/useDebounced.ts`.

## What you have to connect

### 1. Backend: mount the feed router before the existing videos router
```ts
import { createFeedService } from './lib/feed/feedService';
import { createPrismaFeedStore } from './lib/feed/feedStore';
import { createVideoFeedRouter } from './routes/videoFeed';
import videosRouter, { getSessionId /*, serializeVideos */ } from './routes/videos';
import { searchLimiter } from './middleware/rateLimit';

const feedService = createFeedService(createPrismaFeedStore(prisma));

app.use('/api/videos',
  createVideoFeedRouter({ service: feedService, serialize: serializeVideos, getSessionId, searchLimiter }),
  videosRouter);
```
`serialize` is the one thing I could not write: it is the function in `routes/videos.ts` that turns video rows into the
JSON the apps receive (media URLs — a local file name or a full R2/ImageKit URL —, uploader, products and what the
viewer has liked/saved, and the holdout rule that hides product tags from some viewers). Export that function and pass it.
Contract: `(rows: FeedVideoRow[], viewerSessionId: string) => Promise<unknown[]>`, one entry per row, same order.
`FeedVideoRow` is a full `Video` row with `products` (ordered) and each product's `site`. `viewerSessionId` is `''` for a
caller without a session. Rows are shared between requests: the function must not modify them.
If your existing function takes different arguments, wrap it in a two-line adapter.

### 2. Mobile: nothing to connect, but check these assumptions
- Player: `expo-video` (the SDK 58 player). If the project uses a different player, only `components/VideoPlayerView.tsx` changes.
- Sharing sends the video's media URL (`lib/videoLinks.ts: videoShareUrl`). Change that one function to share a page link.
- The top bar (search, upload, notifications, profile) is new. If your original FeedScreen had other controls, merge them in.
- Product tags use `api.clickThrough` + `openWebLink` (tracked links), as the web app does.

### 3. Web: add the routes
```tsx
<Route path="/discover" element={<DiscoverPage />} />
<Route path="/v/:videoId" element={<WatchRoute />} />
```

## Guarantees that are tested
- A hidden video never appears in any list, search, hashtag page or trending (query shapes are asserted).
- A garbled cursor, empty search text, huge/odd `limit`, array-valued query parameters, a bad hashtag: 400 or an empty
  list, never a 500 or a hang. A failing serializer gives a clean 500 and the server keeps serving.
- 300 simultaneous Trending requests cost one candidate query and one stats query. If the database fails, the last good
  Trending answer is served.
- Paging visits every public video exactly once, in order, including videos with identical timestamps; pinned videos sit
  on top of page 1 only.
- Mobile: only the visible video plays (the next is prepared paused); everything pauses when a page covers it or the app
  goes to the background; the guest-prompt timer counts only real playing; a released native player never throws.
- Search waits for typing to stop, asks once, ignores answers for an old query, and shows what it has when one of its
  two requests fails.

## What was not run
Prisma's generated queries are type-checked against your schema but could not be executed here (the query engine cannot
be downloaded in this environment); the trending-hashtags SQL was run on a real PostgreSQL 16. Nothing was run on a
device or in a browser, and ESLint, the Expo build and the Vite build were not run.
