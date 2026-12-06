These modules are the web copy of `mobile/src/lib/normalize` (same code; the web app has no points/promotions
screens, so `rewards.ts` is left out, and `products.ts` keeps a suggestion's `shop`). The mobile app and the web
app are built and deployed separately and cannot import from each other, so a change to a normaliser belongs in
both places.
