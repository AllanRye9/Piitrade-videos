# Security notes

Last reviewed December 2026 by reading the code and running `npm audit`. It was not a penetration test.

## Setting up a public deployment
| Setting | Why |
|---|---|
| `NODE_ENV=production` | Outside `development`/`test`, a missing or placeholder secret is replaced by a random one for that process (with a warning in the log) instead of a readable default. |
| `JWT_SECRET` (16+ random characters, `openssl rand -hex 32`) | Signs admin tokens. `change-me` and the docker-compose default are rejected. Without a real value admin logins stop working at every restart. |
| `ADMIN_SETUP_CODE` | The first admin registration is open to anyone until it is used; the code stops a stranger claiming a fresh instance. |
| `ALLOWED_ORIGIN` | While unset, any website may call the API from a browser. No cookies are used, so this is abuse surface rather than a login risk. |
| `ATTRIBUTION_SALT`, `MOMO_CALLBACK_SECRET` | Fall back to `JWT_SECRET`; same strength rules. Changing the salt makes old click de-duplication hashes unmatchable. |
| `TRUST_PROXY` | Number of proxies in front of the API (default 1). Rate limits and click de-duplication use the client IP it derives. |
Admin → System shows whether the secrets are strong (`jwtSecret` is false for a missing, placeholder or short value).

## Fixed in December 2026
- **Dependencies:** `npm audit` reported 9 backend issues (1 critical, 4 high), 4 in the worker and 2 in the web app. Backend and
  worker are now at 0 (express 4.22.3, sharp 0.35.6, multer, body-parser, compression, proxy-addr, qs updated; `uuid` replaced by
  Node's built-in `crypto.randomUUID`). The web app moved to react-router-dom 7, which fixes the open-redirect and ReDoS advisories.
- **Forgeable admin tokens:** with `JWT_SECRET` unset, the server only logged a warning and signed tokens with a key published in
  this repository (and `.env.example` shipped `JWT_SECRET=change-me`). Now see the table above. Tokens are also verified as HS256 only.
- **Same weakness for** the payment-callback token and the click-hash salt.
- The admin setup code is compared in constant time.
- docker-compose published Postgres (default password) on every network interface; it is now bound to `127.0.0.1`.
- The saved-items panel only opens `http(s)` links (defence in depth; the server already derives them from validated products).

## Checked, no problem found
- **SQL injection:** the raw queries are fixed or parameterised; everything else goes through Prisma.
- **XSS:** no `dangerouslySetInnerHTML`/`innerHTML` in the web app; the server-rendered embed, permalink, sitemap and oEmbed pages
  escape every value (`esc`).
- **Open redirect:** `/go` only redirects to a pinned product's link or to a link on a connected shop's host (`hostMatchesSite`).
- **Uploads:** disk uploads are limited to an extension list and renamed to a random UUID; images are memory-only and re-encoded.
- **Admin routes** re-read role and disabled state from the database on every request.
- **Secrets in the repository:** none found; `.env` is git-ignored.

## Remaining risks (design decisions, not changed)
- **The session id is a bearer credential.** Account actions are authorised by the `X-Session-Id` header. Anyone who learns a
  session id can act as that account. It is only sent in a header (never a URL) and never returned in API responses, but a
  signed token issued at login would be stronger. This is the largest structural risk.
- **Shop URLs are checked by hostname only** (`isPublicHttpUrl`): a name that resolves to a private address, or DNS rebinding,
  is not caught. Only admins can enter these URLs.
- **Admin tokens live 7 days** and are kept in the browser's local storage, so any XSS would expose them.
- Not reviewed: nginx/Vercel response headers (CSP etc.), the mobile app's storage, and infrastructure (Railway, R2, Postgres access).
