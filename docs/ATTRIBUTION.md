# Attribution and creator points

Every outbound product tap is logged, and shops report sales back so creators earn **points**. (Points replaced the old cash commission; how they work and what they buy is in [POINTS_AND_PROMOTIONS.md](POINTS_AND_PROMOTIONS.md).)

## Flow

1. A viewer taps a product chip (or a "Find on Piitrade" result). The tap goes through `GET /go/:videoId/:productId` (web, embeds) or `POST /api/attribution/click` (the app), which logs a click and returns/redirects to the product URL with
   `utm_source=piitrade_videos&utm_medium=video&utm_campaign=<videoId>&pv_click=<token>`.
2. Your shop stores `pv_click` with the visitor's session/order (cookie, cart attribute, order meta).
3. When the order is placed/paid, your server POSTs the conversion (below).
4. The video's creator earns points: `max(1, floor(order value ÷ order value per point))`, capped if the admin set a cap. The rate is a global default (Admin → Points) that a shop can override (Admin → Shops → *Order value per point*). The points start **pending** and become usable after the hold period (default 7 days), so a refund can still cancel them. Creators see them in the app (Settings → Points).
5. If the order is later refunded or cancelled, your server POSTs a reversal (below): points still on hold are voided, points already usable are taken back.

An order placed more than 30 days after the click can't earn points. A creator buying through their own signed-in link is recorded but earns nothing. Repeat taps within 10 s are one click.

**Saves.** In the app, tapping a product tag first *saves* it (no navigation, video keeps playing); the viewer opens it later from Saved items, and that tap is the click above. Saves are reported per shop in Admin → Attribution as an early interest signal, before any click or sale.

## Conversion postback

```
POST {PUBLIC_WEB_URL}/api/attribution/conversion
Content-Type: application/json
X-Piitrade-Site:      <shop slug>
X-Piitrade-Timestamp: <unix time in milliseconds>
X-Piitrade-Signature: <hex HMAC-SHA256 of "<timestamp>.<raw request body>" with the shop's postback secret>

{ "clickToken": "<pv_click value>", "orderId": "ORD-1001", "amount": 50000, "currency": "UGX", "orderedAt": "2026-11-28T09:30:00Z" }
```

* `amount` is the order value in major units (50000 = UGX 50,000). Positive number.
* `orderedAt` (optional, ISO date or unix milliseconds) is when the customer placed the order. **Send it if you confirm orders later** (cash on delivery, mobile-money confirmation): the 30-day window is measured from the click to this time, not to when the postback arrives. Without it, "now" is used. It must not be in the future or before the click.
* **Idempotent** per `(shop, orderId)`: re-sending returns `200 {"duplicate": true}` and changes nothing, so retry freely.
* `201` = recorded (`credited` says whether points were awarded, `points` how many). `401` bad signature/stale timestamp (±5 min). `404` unknown click token. `422` outside the 30-day window, or an impossible `orderedAt`.
* The secret is shown once in Admin → Shops (reveal or rotate later; rotating invalidates the old one at once).

## Refund / cancellation postback

```
POST {PUBLIC_WEB_URL}/api/attribution/reversal      (same three headers and signature as above)

{ "orderId": "ORD-1001", "reason": "customer returned the item" }
```

* Voids the points if they are still on hold; otherwise adds a "taken back" line to the creator's history (their balance can go below zero if they already used the points).
* **Idempotent**: a second report for the same order returns `200 {"duplicate": true}`. `404` unknown order.

### Signing examples

Node:
```js
const crypto = require('crypto');
const ts = String(Date.now());
const body = JSON.stringify({ clickToken, orderId, amount, currency });
const sig = crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex');
await fetch(URL, { method: 'POST', headers: { 'content-type': 'application/json', 'x-piitrade-site': SLUG, 'x-piitrade-timestamp': ts, 'x-piitrade-signature': sig }, body });
```

PHP:
```php
$ts = (string) round(microtime(true) * 1000);
$body = json_encode(['clickToken' => $token, 'orderId' => $order, 'amount' => $amount, 'currency' => 'UGX']);
$sig = hash_hmac('sha256', $ts . '.' . $body, $secret);
```

Sign the exact bytes you send.

## Privacy

Clicks store only salted one-way hashes of the viewer's session id and IP address (never the raw values) plus the destination URL and video. No device identifiers. Suggested retention: delete clicks with no conversion after 90 days. Mention click tracking in your privacy policy, and obtain consent where your jurisdiction requires it for the shop-side `pv_click` cookie.

Set `ATTRIBUTION_SALT` in production (defaults to `JWT_SECRET`). Changing it makes old hashes unmatchable.

## Ranking

A video's trending score is multiplied by a conversion factor between 0.8× and 1.5×, computed from a smoothed click→sale rate (a new video with no data is neutral, so one lucky sale can't dominate).
