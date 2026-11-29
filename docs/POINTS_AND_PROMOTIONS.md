# Points, product promotion and mobile-money payments

Creators no longer earn cash commission. They earn **points** when a shop reports a sale that started on their video. Anyone can apply to have a product promoted; the fee is paid with **MTN or Airtel mobile money**, or with points once the creator's balance reaches a threshold the admin sets.

## The loop

```
viewer taps a product in a video ──► shop reports the sale ──► creator earns points (pending, then usable)
                                                                         │
creator (or anyone) applies to promote a product ──► admin approves and quotes the fee ──► pays by MoMo  ─┐
                                                                                            or by points ─┴─► promotion goes live (first in search)
```

## Earning points

* Points for a sale = `max(1, floor(order value ÷ order value per point))`, capped if the admin set a cap. **Every credited sale earns at least 1 point.**
* Order value per point is a global default (Admin → Points → Settings, default UGX 10,000) that a shop can override (Admin → Shops → *Order value per point*; 0 = use the default).
* New points are **pending** for the hold period (default 7 days) so a refund can still cancel them, then become **available**. A background job releases them; reading a balance also releases anything due.
* Refund: the shop sends a signed reversal ([ATTRIBUTION.md](ATTRIBUTION.md)). Pending points are voided; available points are taken back with a "taken back" line (the balance can go below zero if they were already used, so a clawback is never lost).
* A creator buying through their own signed-in link earns nothing. One sale can only credit once (database-unique), however often the shop retries.
* The ledger (`PointEntry`) is append-only. Balance is always summed from it, never stored, so it cannot drift. Admins correct mistakes with adjustments (reason required, audit-logged); an adjustment cannot push a balance below zero.

## Using points

Points can pay for a promotion only when **balance ≥ the admin's threshold (Admin → Points → Settings, default 100) and ≥ the price in points**. Below the threshold the app shows how many more are needed. Spending and going live happen in one database transaction under a per-creator row lock: two taps at once cannot overspend, and a failed spend leaves the application payable.

## Promotion lifecycle

| Status | Meaning | Next |
|---|---|---|
| `pending_review` | Applied; waiting for an admin | approved / rejected / cancelled |
| `approved` | Admin quoted the fee (and points price) and a payment deadline (default 72 h) | pay → `active`; deadline passes → `lapsed`; cancel |
| `active` | Paid; runs for the package length (a second booking of the same product starts when the first ends) | `completed`, or `suspended` ↔ `active` |
| `suspended` | Paused by an admin; resuming adds the paused time back | |
| `completed` / `rejected` / `cancelled` / `lapsed` | Final | |

**The fee is collected after approval**, so a rejection never needs a refund (MoMo refunds need a separate payout product). A fee of 0 goes live immediately on approval.

The product link must be on a connected partner shop. While a promotion is `active` its product is flagged `promoted` and listed first in product search ("Promoted" label in the app), and outbound clicks on it are counted on the application so the owner sees results.

Every step writes a **follow-up trail** (`PromotionEvent`) the applicant sees in plain words ("Piitrade team", never an admin's email) plus in-app notifications (approved, rejected with reason, payment received/failed, reminder in the last 24 h, finished). Admins can add internal notes (hidden) or notes the applicant sees.

## Mobile-money payments

Provider adapters: `backend/src/lib/momo/` (`mtn.ts`, `airtel.ts`, `mock.ts`). Configure in `backend/.env` (see `.env.example`). Admin → Payments → *Setup* shows which networks are connected and the Airtel callback address to register.

* The payer chooses MTN or Airtel and enters a Uganda number (`07…`, `+256 7…`, spaces fine). The server sends the exact fee; the amount is never taken from the client.
* The payer approves with their PIN on their phone. The app polls every 5 s; the server polls the provider every 20 s as well.
* **The provider is the source of truth.** A callback never settles a payment; it only makes the server ask the provider for the real status. If a callback is lost, polling still finds the result. A forged callback therefore can't mark anything paid.
* States: `initiated → pending → successful | failed | expired | cancelled`. A request nobody answers expires after 10 minutes, but a **late approval is still honoured** (expired payments are re-checked for 6 hours).
* Every settle is a conditional update, so callbacks, polls and admin actions racing each other settle a payment once.
* If we can't tell whether the provider received a request (timeout), the payment stays open and the poll finds out, rather than risking a second prompt.
* Up to 5 attempts per application. A second open request is reused, not duplicated.

### Transaction history and follow-up (Admin → Payments)

* Filter by status, network, date range, "needs follow-up"; search by our reference (`PV-…`), the provider's reference, or a phone number in any format.
* Summary: collected today / 7 days / 30 days, success rate, by network, waiting, needing follow-up.
* **Payment detail** shows the full event trail: our request, each callback, each status check, every admin action with who did it.
* **Export CSV** for reconciling against the MTN/Airtel statements (formula-injection safe; masked phone numbers unless the admin has `payments.manage`).
* Actions (need `payments.manage`, all audit-logged): *Re-check* now; *Mark received* when money is in the account but the provider never confirmed (needs a reason, optionally the statement reference); *Cancel* a stuck request; *Resolve* a follow-up.
* **Follow-up queue** is filled automatically when money arrives that doesn't fit: a second payment for an application already paid, a payment for a cancelled application, or an admin cancelling a paid application with "refund" (points are returned automatically; mobile-money refunds are flagged for finance to send by hand, because there is no payout channel in this system).

## Admin map

| Page | What it does | Permission |
|---|---|---|
| Promotions | Review queue with counts; approve (change fee/points price), reject (reason), pause/resume, extend, cancel (± refund), notes; manage packages | `promotions.view` / `.manage` |
| Payments | Transaction history, summary, export, re-check, mark received, follow-up | `payments.view` / `.manage` |
| Points | Circulation, holders, ledger, adjustments, release/reverse an entry, **all the settings** (rate, minimum, cap, hold days, threshold, pay window, networks on/off, points on/off, open-application limit) | `points.view` / `.manage` |
| Shops | Per-shop order value per point | `sites.*` |
| Old cash payouts | Read the legacy cash ledger | `payouts.view` |

## API summary

Applicant (signed in): `GET /api/points`; `GET /api/promotions/config` (public), `GET /api/promotions/active` (public), `GET|POST /api/promotions`, `GET /api/promotions/:id`, `POST /api/promotions/:id/{cancel,pay/momo,pay/points,refresh}`.
Shops: `POST /api/attribution/{conversion,reversal}` (signed).
Providers: `POST|PUT /api/payments/callback/mtn/:paymentId/:token`, `POST|PUT /api/payments/callback/airtel/:token`.
Admin: `/api/admin/{promotions,payments,points}` (see the route files).

## Going live checklist

1. Run migration `20250124000000_points_and_promotions` (it adds tables and columns, drops nothing; the old `PayoutEntry` and `Site.commissionPct` stay for rollback). It seeds three starter packages (UGX 20,000 / 35,000 / 60,000 and 100 / 175 / 300 points): **change them to your real prices** in Admin → Promotions → Packages.
2. Get MTN MoMo Collection credentials (subscription key, API user and key) and Airtel Money Open API credentials from the providers. Put them in `.env`. Set `PUBLIC_API_URL` to your public https API address and register the Airtel callback shown in Admin → Payments → Setup.
3. **Run each adapter against the provider's sandbox before real money.** The adapters follow the providers' public documentation (MTN: request-to-pay with `X-Reference-Id`, status polling; Airtel: collection USSD push, `TS/TF/TIP` status codes), but they have not been run against live endpoints. Items to confirm with each provider: MTN production base URL and target-environment name for Uganda, that the production currency is UGX, Airtel's required headers/encryption for your account, how long a pending request lives, and the error codes they return.
4. Tell partner shops about `orderedAt` and the refund postback ([ATTRIBUTION.md](ATTRIBUTION.md)).
5. Decide the points economics (order value per point, threshold, hold days). Defaults are placeholders.
6. Review the privacy policy wording added for phone numbers and payment records, and keep payment records as long as your accounting rules require.

## Rollback

Switch promotions off (Admin → Points → Settings) and points earning off. Nothing needs to be dropped. Existing points, applications and payment records stay.

## Known limits

* Points do not expire. Points are not transferable or cashable.
* One person can use points or money for an application, not a split.
* Self-referral detection covers signed-in app taps; a creator buying through a web link while signed out, or through a second account, is not detected. Compare buyer details on the shop side if this matters.
* Mobile-money refunds are manual (flagged in the follow-up queue).
* The promotion effect is "first in product search with a Promoted label". Other placements (a feed shelf, the Discover page) are not built.
* Only products on partner shops can be promoted.
