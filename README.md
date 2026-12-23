# Piitrade Videos

Short-video platform for the Piitrade marketplace (Uganda first, multi-country): a swipe feed with shoppable product tags,
creator uploads (pick a file or record with the camera) with on-device trimming and editing, visual search, attribution and points rewards, shop embeds, and an
admin dashboard. Web, Android app and API deploy separately.

| Folder | What it is |
|---|---|
| `frontend/` | Web app and admin: React 18, TypeScript, Vite, React Router. Served by nginx (`frontend/nginx.conf`) or Vercel (`vercel.json`). |
| `backend/` | API: Node, Express, Prisma, PostgreSQL. Uploads go to local disk or Cloudflare R2; ffmpeg transcodes. |
| `mobile/` | Android/iOS app: Expo, React Native. |
| `worker/` | Local stand-in for the image-identification AI service (production points `AI_SEARCH` at the real one). |
| `tests/` | Cross-project checks: API contracts, web/mobile parity, repo integrity. |
| `docs/` | Design and operations notes (index below). |

## Run it
```bash
docker compose up --build            # Postgres, API (port 4000), web, AI stand-in
npm run migrate                      # apply Prisma migrations
cd backend && npm i && npm run dev   # or run pieces by hand
cd frontend && npm i && npm run dev
```
Copy `backend/.env.example` and `frontend/.env.production.example` and set real secrets. For production set `NODE_ENV=production`,
`JWT_SECRET` (16+ random characters), `ADMIN_SETUP_CODE` and `ALLOWED_ORIGIN`; see `docs/SECURITY.md`.
`./deploy.sh` is the deployment helper (Railway: Docker images, migrations run on release).

## Check it
```bash
npm run check            # typecheck (backend, web, mobile) + every test suite
npm run test:backend     # builds the backend, then runs node --test
npm run test:web         # vitest + plain-Node logic tests
npm --prefix frontend run lighthouse:ci   # Lighthouse on the live site (see "Performance")
```

## What the feeds do
- **Latest**: newest first, admin-pinned videos on top of page 1, cursor paging.
- **Trending**: shared score (engagement × freshness × conversion factor × location boost), cached 30 s, videos you
  already watched moved to the end, ones you dismissed hidden.
- **For You**: Trending re-ranked per viewer from likes, saves, follows and watch time, with variety rules and a
  "Not interested" action. See `docs/PERSONALIZATION.md`.
- **Discover** (`/discover`), **Watch page** (`/watch/:id`), hashtag pages, search, and the shareable `/v/:id` permalink
  (server-rendered for SEO and oEmbed; nginx and Vercel route `/v/*`, `/go/*`, `/embed/*` to the API).

## Performance
The home route is bundled with the entry (no lazy `App` chunk), the first video's poster is preloaded and fetched at high
priority, and the feed request starts from `index.html` before the app boots. Lighthouse's LCP check
(`frontend/.lighthouserc.json`) is a warning at 2.5 s, not a failure. Plain API calls time out after 30 s.

## Docs
| File | About |
|---|---|
| `docs/PROJECT_STRUCTURE.md` | Where things live; what must stay in step across folders |
| `docs/FEED.md` | Feed, Trending, Discover, search: endpoints and guarantees |
| `docs/PERSONALIZATION.md` | For You: signals, ranking, privacy, deploy notes |
| `docs/GUARDRAIL.md` | Do product tags hurt watch time? (hold-out experiment) |
| `docs/VIDEO_PIPELINE.md` | Upload, transcode, frame standard, editing |
| `docs/ATTRIBUTION.md`, `docs/POINTS_AND_PROMOTIONS.md` | Click tracking, conversions, points (the only reward and the only way to pay for a promotion) |
| `docs/EMBEDS.md`, `docs/LISTING_SPEC.md`, `docs/PARTNERS.md` | Shop embeds, the listing API spec, partner onboarding |
| `docs/ADMIN.md` | Admin dashboard |
| `docs/SECURITY.md` | Hardening checklist for a public deployment, review findings, remaining risks |
| `docs/GLOBAL_POSITIONING.md` | Multi-country strategy; `docs/IMPLEMENTATION_STATUS.md` says what is built |
| `CHANGES.md` | Change history, newest first |
