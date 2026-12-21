# Points and product promotion

**Points are the only reward and the only currency inside Piitrade Videos.** Creators earn points when a shop reports a sale that started on their video, and spend points to have a product promoted. There is no cash commission, no mobile-money (MTN/Airtel) payment, no payout ledger and no UGX fee anywhere in the product, the API or the admin. (They were removed in December 2026; see CHANGES.md.)

## The loop

```
viewer taps a product in a video ──► shop reports the sale ──► creator earns points (pending, then usable)
                                                                         │
creator (or anyone) applies to promote a product ──► admin approves and sets the price in points ──► applicant pays with points ──► promotion goes live (first in search)
```

## Earning points

Two ways: **daily check-in** (below) and **sales** from products tagged in a creator's videos.

### Daily check-in
* A signed-in creator taps **Check in** (mobile: Points sheet) once a day and earns **1 point** at once, no hold. Every **7th consecutive day** adds a **5-point** bonus. Missing a day restarts the streak at 1.
* The day is the Kampala calendar day (UTC+3). One check-in per person per day is database-unique (`PointEntry` `sessionId + dayKey`), so double taps and two devices cannot credit twice.
* Admin → Points → *Daily check-in*: on/off, points per day, streak length (0 = no bonus), bonus. Also off when the whole points programme is off. Changes need no migration beyond `20261221000000_daily_check_in` (adds `dayKey`, `streak`).

### Sales
* Points for a sale = `max(1, floor(order value ÷ order value per point))`, capped if the admin set a cap. **Every credited sale earns at least 1 point.**
* Order value per point is a global default (Admin → Points → Settings, default UGX 10,000) that a shop can override (Admin → Shops → *Order value per point*; 0 = use the default).
* New points are **pending** for the hold period (default 7 days) so a refund can still cancel them, then become **available**. A background job releases them; reading a balance also releases anything due.
* Refund: the shop sends a signed reversal ([ATTRIBUTION.md](ATTRIBUTION.md)). Pending points are voided; available points are taken back with a "taken back" line (the balance can go below zero if they were already used, so a clawback is never lost).
* A creator buying through their own signed-in link earns nothing. One sale can only credit once (database-unique), however often the shop retries.
* The ledger (`PointEntry`) is append-only. Balance is always summed from it, never stored, so it cannot drift. Admins correct mistakes with adjustments (reason required, audit-logged); an adjustment cannot push a balance below zero.

## Using points

A promotion is paid with points only, once **balance ≥ the admin's threshold (Admin → Points → Settings, default 100) and ≥ the price in points**. Below the threshold the app shows how many more are needed. Spending and going live happen in one database transaction under a per-creator row lock: two taps at once cannot overspend, and a failed spend leaves the application payable. If an application has no points to its name (price 0) it is a free, admin-sponsored promotion and goes live as soon as it is approved.

Someone with no points can still apply; an admin can credit points with an adjustment (reason required) or sponsor the promotion with a price of 0.

## Promotion lifecycle

| Status | Meaning | Next |
|---|---|---|
| `pending_review` | Applied; waiting for an admin | approved / rejected / cancelled |
| `approved` | Admin set the price in points and a payment deadline (default 72 h) | pay → `active`; deadline passes → `lapsed`; cancel |
| `active` | Paid; runs for the package length (a second booking of the same product starts when the first ends) | `completed`, or `suspended` ↔ `active` |
| `suspended` | Paused by an admin; resuming adds the paused time back | |
| `completed` / `rejected` / `cancelled` / `lapsed` | Final | |

**Points are spent after approval**, so a rejection never needs a refund. Cancelling a paid promotion as an admin can return the points (once).

The product link must be on a connected partner shop. While a promotion is `active` its product is flagged `promoted` and listed first in product search ("Promoted" label in the app), and outbound clicks on it are counted on the application so the owner sees results.

Every step writes a **follow-up trail** (`PromotionEvent`) the applicant sees in plain words ("Piitrade team", never an admin's email) plus in-app notifications (approved, rejected with reason, reminder in the last 24 h, finished). Admins can add internal notes (hidden) or notes the applicant sees.

## Admin map

| Page | What it does | Permission |
|---|---|---|
| Promotions | Review queue with counts; approve (set the points price), reject (reason), pause/resume, extend, cancel (± return points), notes; manage packages (name, days, points price) | `promotions.view` / `.manage` |
| Points | Circulation, holders, ledger, adjustments, release/reverse an entry, **all the settings** (rate, minimum, cap, hold days, threshold, pay window, points on/off, promotions on/off, open-application limit) | `points.view` / `.manage` |
| Shops | Per-shop order value per point | `sites.*` |
| Attribution | Clicks, sales (the shops' own order value), points earned | `attribution.view` |

Order values are the shops' own sales, reported by the shop; Piitrade never collects or pays out money.

## API summary

Applicant (signed in): `GET /api/points` (includes `checkIn`), `GET|POST /api/points/check-in`; `GET /api/promotions/config` (public), `GET /api/promotions/active` (public), `GET|POST /api/promotions`, `GET /api/promotions/:id`, `POST /api/promotions/:id/{cancel,pay/points}`.
Shops: `POST /api/attribution/{conversion,reversal}` (signed).
Admin: `/api/admin/{promotions,points}` (see the route files).

## Going live checklist

1. Run migrations. `20250124000000_points_and_promotions` adds the tables and seeds three starter packages; `20261220000000_points_only` **drops** `MomoPayment`, `MomoPaymentEvent`, `PayoutEntry`, `Site.commissionPct` and the UGX fee columns, and gives any active package that had no points price 100 points. **If you ever took real payments or recorded payouts, export those tables first** and keep them for accounting.
2. Set the packages' points prices in Admin → Promotions → Packages (starter: 100 / 175 / 300).
3. Tell partner shops about `orderedAt` and the refund postback ([ATTRIBUTION.md](ATTRIBUTION.md)).
4. Decide the points economics (order value per point, threshold, hold days). Defaults are placeholders.
5. The `.env` no longer needs any payment-provider settings.

## Rollback

Switch promotions off (Admin → Points → Settings) and points earning off. The points ledger is never destroyed. The dropped payment/payout tables cannot be restored except from a backup taken before the migration.

## Known limits

* Check-in points can be farmed with extra accounts. The amounts are small by design and the admin can lower or switch them off; tie bigger rewards to sales, not check-ins.
* Points do not expire. Points are not transferable, cashable or purchasable.
* New users cannot buy points: they come from sales on their own videos or an admin adjustment.
* Self-referral detection covers signed-in app taps; a creator buying through a web link while signed out, or through a second account, is not detected. Compare buyer details on the shop side if this matters.
* The promotion effect is "first in product search with a Promoted label". Other placements (a feed shelf, the Discover page) are not built.
* Only products on partner shops can be promoted.
