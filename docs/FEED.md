# Feed, Trending, For You, Discover and Search

These are written to keep working when the server sends something unexpected. 

## Endpoints (`/api/videos`, all in `routes/videos/feed.ts`)
| Route | Returns |
|---|---|
| `GET /` | Latest: newest first, cursor paging; admin-pinned videos on top of page 1 only |
| `GET /trending` | Top 50 by the shared score (`lib/feed/feedRank.ts`); the ranked pool is cached 30 s; videos the viewer watched go last, dismissed ones are hidden |
| `GET /for-you` | Trending re-ranked for the viewer (`docs/PERSONALIZATION.md`); no cursor |
| `GET /search?q=` | Videos, creators and hashtags matching the text |
| `GET /hashtag/:tag`, `GET /hashtags/trending` | A hashtag's videos (cursor); trending hashtags |
| `POST /:id/not-interested`, `DELETE /for-you/interests` | Dismiss a video; forget what For You learned |

Every list excludes hidden videos. The shared ranking is `lib/feed/feedRank.ts`; the per-viewer ranking is
`lib/feed/personalization.ts`. An earlier standalone feed module was never mounted and has been removed.

## Web (`frontend/src`)
- The feed (`/`) has three tabs in `components/TopBar.tsx`: Latest, Trending, For You. `App.tsx` gives each request a ticket
  so a slow earlier answer can never overwrite a newer one.
- `features/discover/` is the `/discover` page (Trending and New tabs, search, trending hashtags); `/discover?q=` pre-fills it.
- `features/feed/WatchPage` is the full watch page at `/watch/:videoId`; Discover grid items open it.
- Pagination and search helpers: `lib/usePagedVideos.ts`, `lib/useDebounced.ts`.

## Mobile (`mobile/src`)
`screens/FeedScreen.tsx`, `screens/Pages.tsx` (`PageHost`: Discover, account, hashtag, single video, viewer), plus
`components/{FeedItem,VerticalFeed,VideoGrid,PagedGrid,PageHeader,VideoPlayerView}.tsx` and
`lib/{usePagedVideos,useDebounced,useAppIsActive,videoProducts,videoLinks}.ts`, `screens/pages/*`.
There is no For You tab or "Not interested" yet. Assumptions to check:
- Player: `expo-video` (the SDK 58 player). With a different player, only `components/VideoPlayerView.tsx` changes.
- Sharing sends the video's media URL (`lib/videoLinks.ts: videoShareUrl`). Change that one function to share a page link.
- Product tags use `api.clickThrough` + `openWebLink` (tracked links), as the web app does.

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
