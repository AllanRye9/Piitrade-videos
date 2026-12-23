# For You (personalized feed)

`GET /api/videos/for-you` is Trending re-ranked for the viewer. No history = plain Trending minus what they have watched.

## Endpoints
| Route | What |
|---|---|
| `GET /api/videos/for-you?limit=` | The personalized list (default 30, max 50), no cursor |
| `POST /api/videos/:id/not-interested` | Dismiss a video for this viewer |
| `DELETE /api/videos/for-you/interests` | Forget everything learned about this session |
| `POST /api/events` (existing) | `watch` events are also what teaches the feed about watching |

Code: `lib/feed/personalization.ts` (pure ranking), `lib/feed/interests.ts` (database side), routes in `routes/videos/feed.ts` and
`routes/events.ts`; mobile: `screens/FeedScreen.tsx`; web: `For You` tab in `components/TopBar.tsx`, `App.tsx`, `VideoMoreSheet`, `ProfileSettings`.

## What it learns from
| Action | Effect on the tags and the uploader of that video |
|---|---|
| Like / save | +3 (unlike / unsave: -3), only when the flag really flipped |
| Watched to the end (≥90%) | +2, once per video |
| Watched at least half | +1, once per video |
| Swiped away within 2 s of a clearly longer video | -1, first report only |
| "Not interested" (⋯ menu) | -5, and the video is never offered again in Trending or For You |
Follows are read live from `Follow` (a followed creator's videos get a 1.5× boost). Your own uploads teach nothing.
Watch reports come from the `watch` events the web app already sends to `POST /api/events`; no new client call.

## How it ranks (`lib/feed/personalization.ts`, pure, tested in `test/personalization.test.js`)
`score = trendingScore × interestMultiplier(0.3–3×) × follow(1.5×) × seen(0.05×)`, then: at most 3 videos per creator,
and every 5th slot is the best unseen video by shared ranking (so the feed cannot narrow into a bubble).
Weights live in `SessionInterest`, fade with a 30-day half-life, and are capped at 80 rows per session.
Trending now also moves already-watched videos to the end.

## Privacy
`DELETE /api/videos/for-you/interests` (Settings → "Reset recommendations") deletes the session's rows. Privacy page updated.

## Deploy
Run the migrations `20261218000000_personalization` (adds `UserVideoState.watchMs/completed` and `SessionInterest`) and `20261219000000_not_interested` (adds `UserVideoState.dismissed`).

## Not done
Latest is untouched (no hiding of seen videos there). The mobile app has the same tabs (Latest / For You / Trending in `screens/FeedScreen.tsx`), More → Not interested (`sheets/MoreSheet.tsx`) and Settings → Reset recommendations, all on the same endpoints.
Candidates are the newest 500 videos plus the 60 newest from followed creators (a followed creator's video outside that is not considered).
"Not interested" also removes the video from the list on screen in Latest, but Latest itself is not filtered, so it can return there after a reload.
Measure it: compare completion rate (the guardrail already stores it) between For You and Trending before making it the default.
