const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createFakeDb } = require('./support/fakeDb');

const fx = createFakeDb();
fx.install();
const resolve = (p) => require.resolve(p);
const stub = (p, exports) => { require.cache[resolve(p)] = { id: resolve(p), filename: resolve(p), loaded: true, exports }; };

// Rate limits have their own behaviour; every limiter just passes here.
const pass = (_q, _s, n) => n();
stub('../dist/middleware/rateLimit', new Proxy({}, { get: () => pass }));
// The admin guard has its own tests (permissions.test.js). Here the request says which permissions it holds.
const ALL = ['promotions.view', 'promotions.manage', 'points.view', 'points.manage'];
const asAdmin = (req) => { req.admin = { email: 'admin@piitrade', role: 'PRIMARY', permissions: (req.header('x-test-perms') ?? ALL.join(',')).split(',').filter(Boolean) }; };
stub('../dist/middleware/requireAdmin', {
  requireAdmin: (req, _s, n) => { asAdmin(req); n(); },
  requirePermission: (perm) => (req, res, n) => { asAdmin(req); return req.admin.permissions.includes(perm) ? n() : res.status(403).json({ error: 'no permission' }); },
});

require('express-async-errors');
const express = require('express');
const { signPostback, hashId } = require('../dist/lib/shops/attribution');
const settings = require('../dist/lib/core/settings');
const promos = require('../dist/lib/rewards/promotions');

let server, base;
before(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/api/attribution', require('../dist/routes/attribution').default);
  app.use('/api/points', require('../dist/routes/points').default);
  app.use('/api/promotions', require('../dist/routes/promotions').default);
  app.use('/api/admin/promotions', require('../dist/routes/admin/promotions').default);
  app.use('/api/admin/points', require('../dist/routes/admin/points').default);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code, ...(err.details || {}) }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

const d = fx.db;
function setSettings(patch) {
  d.appSetting.length = 0;
  if (patch) d.appSetting.push({ key: 'site', value: JSON.stringify(patch), updatedAt: new Date(), updatedBy: 't' });
  settings.clearSettingsCache();
}
beforeEach(() => {
  fx.reset();
  setSettings(null);
  d.site.push({ id: 's1', slug: 'shop', name: 'Shop', baseUrl: 'https://shop.com', active: true, currency: 'UGX', unitsPerPoint: 0, postbackSecret: 'sec-123' });
  d.promotionPackage.push({ id: 'p1', name: 'Starter', description: '', durationDays: 7, pointsCost: 100, active: true, sortOrder: 1 });
  d.sessionProfile.push({ id: 'sp1', sessionId: 'u1', handle: 'creator1', userId: 'usr1' }, { id: 'sp2', sessionId: 'u2', handle: 'creator2', userId: 'usr2' }, { id: 'sp3', sessionId: 'guest', handle: null, userId: null });
});

const call = (method, path, body, headers = {}) => fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const as = (session) => ({ 'x-session-id': session });

// ------------------------------------------------------------ the shop's postbacks
let n = 0;
const addClick = (o = {}) => { const row = { id: `click${++n}`, token: `tok${n}`, siteId: 's1', videoId: 'v1', creatorSessionId: 'u1', viewerHash: null, ipHash: null, createdAt: new Date(), ...o }; d.click.push(row); return row; };
// fetch with a raw string body (so the signature covers exactly what is sent)
const send = (path, payload, o = {}) => {
  const raw = JSON.stringify(payload);
  const ts = String(o.ts ?? Date.now());
  return fetch(`${base}/api/attribution/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-piitrade-site': 'shop', 'x-piitrade-timestamp': ts, 'x-piitrade-signature': signPostback(o.secret ?? 'sec-123', ts, raw) }, body: raw });
};
const sale = (click, extra = {}) => send('conversion', { clickToken: click.token, orderId: `ORD-${++n}`, amount: 50000, currency: 'UGX', ...extra });
const entryFor = (conversionId) => d.pointEntry.find((e) => e.conversionId === conversionId);
const daysAgo = (x) => new Date(Date.now() - x * 86_400_000);

test('a sale credits points by the admin’s rules: a shop’s own rate, a cap, no hold, or nothing when the programme is off', async () => {
  let r = await (await sale(addClick())).json();
  assert.deepEqual([r.points, entryFor(r.conversionId).status], [5, 'pending']);

  d.site[0].unitsPerPoint = 2500; // this shop: 1 point per UGX 2,500
  r = await (await sale(addClick())).json();
  assert.equal(r.points, 20);

  setSettings({ rewards: { maxPointsPerSale: 8, holdDays: 0 } });
  r = await (await sale(addClick())).json();
  assert.deepEqual([r.points, entryFor(r.conversionId).status], [8, 'available']);

  setSettings({ rewards: { enabled: false } });
  r = await (await sale(addClick())).json();
  assert.deepEqual([r.points, r.credited], [0, false]);
  assert.ok(d.conversion.some((c) => c.id === r.conversionId), 'the sale is still recorded');
  assert.ok(!entryFor(r.conversionId));
});

test('the attribution window runs to when the ORDER was placed, so a shop that confirms late does not lose the creator’s points', async () => {
  const old = addClick({ createdAt: daysAgo(31) });
  assert.equal((await sale(old)).status, 422, 'no order time given: it is simply too late');
  const late = await sale(old, { orderedAt: new Date(old.createdAt.getTime() + 2 * 86_400_000).toISOString() });
  assert.equal(late.status, 201, 'the order was placed two days after the click; the shop only confirmed it now');
  assert.equal((await sale(old, { orderedAt: new Date(old.createdAt.getTime() + 31 * 86_400_000).toISOString() })).status, 422, 'ordered after the window');
});

test('order times that cannot be right are refused', async () => {
  const click = addClick({ createdAt: daysAgo(2) });
  assert.equal((await sale(click, { orderedAt: new Date(Date.now() + 3600_000).toISOString() })).status, 422, 'in the future');
  assert.equal((await sale(click, { orderedAt: daysAgo(5).toISOString() })).status, 422, 'before the click');
  assert.equal((await sale(click, { orderedAt: 'yesterday-ish' })).status, 400, 'not a date');
  assert.equal((await sale(click, { orderedAt: Date.now() - 3600_000 })).status, 201, 'unix milliseconds are accepted');
});

test('a creator buying through their own link earns no points (the sale is still recorded)', async () => {
  const click = addClick({ viewerHash: hashId('u1') });
  const r = await (await sale(click)).json();
  assert.deepEqual([r.credited, r.selfReferral, r.points], [false, true, 0]);
});

test('a refund voids points still on hold and takes back spendable ones; reporting it twice does nothing', async () => {
  const held = await (await sale(addClick())).json();
  const heldOrder = d.conversion.find((c) => c.id === held.conversionId).externalOrderId;
  let r = await (await send('reversal', { orderId: heldOrder, reason: 'customer returned it' })).json();
  assert.deepEqual([r.ok, r.voidedPoints, r.reversedPoints], [true, 5, 0]);
  assert.equal(entryFor(held.conversionId).status, 'void');
  assert.ok(d.conversion.find((c) => c.id === held.conversionId).reversedAt);
  r = await (await send('reversal', { orderId: heldOrder })).json();
  assert.equal(r.duplicate, true);

  setSettings({ rewards: { holdDays: 0 } });
  const spendable = await (await sale(addClick())).json();
  const order2 = d.conversion.find((c) => c.id === spendable.conversionId).externalOrderId;
  r = await (await send('reversal', { orderId: order2 })).json();
  assert.deepEqual([r.voidedPoints, r.reversedPoints], [0, 5]);
  assert.ok(d.pointEntry.some((e) => e.kind === 'reversal' && e.points === -5 && e.refEntryId === entryFor(spendable.conversionId).id));
  assert.ok(d.notification.some((x) => x.recipientSessionId === 'u1' && /taken back/.test(x.commentText)));
});

test('refund reports are signed like sales, and unknown orders are 404', async () => {
  assert.equal((await send('reversal', { orderId: 'NOPE' })).status, 404);
  assert.equal((await send('reversal', { orderId: 'X' }, { secret: 'wrong' })).status, 401);
  assert.equal((await send('reversal', { orderId: 'X' }, { ts: Date.now() - 3600_000 })).status, 401);
  assert.equal((await send('reversal', {})).status, 400);
});

// ------------------------------------------------------------ the creator’s points screen
test('GET /api/points shows the balance, what is on hold, the rules and the ledger — and needs an account', async () => {
  assert.equal((await call('GET', '/api/points', undefined, as('guest'))).status, 401);
  await sale(addClick()); // 5 pending
  d.pointEntry.push({ id: 'seed', sessionId: 'u1', kind: 'earn', points: 120, status: 'available', createdAt: new Date(Date.now() + 1000), note: 'seed' });
  const r = await (await call('GET', '/api/points?limit=1', undefined, as('u1'))).json();
  assert.deepEqual([r.balance.available, r.balance.pending, r.canRedeem], [120, 5, true]);
  assert.equal(r.rules.redeemThreshold, 100);
  assert.equal(r.entries.length, 1);
  assert.ok(r.nextCursor);
  const next = await (await call('GET', `/api/points?limit=5&cursor=${r.nextCursor}`, undefined, as('u1'))).json();
  assert.equal(next.entries.length, 1);
  assert.equal((await (await call('GET', '/api/points', undefined, as('u2'))).json()).balance.available, 0, 'nobody sees anyone else’s');
});

// ------------------------------------------------------------ applying, paying with points, following up
const PRODUCT = { productUrl: 'https://shop.com/p/9', title: 'Dining table', description: 'Solid mahogany', packageId: 'p1' };

test('the public config tells the app what it can offer', async () => {
  const c = await (await call('GET', '/api/promotions/config')).json();
  assert.equal(c.enabled, true);
  assert.deepEqual(c.packages.map((p) => [p.name, p.pointsCost]), [['Starter', 100]]);
  assert.equal('feeUgx' in c.packages[0], false, 'packages are priced in points only');
  assert.equal('networks' in c, false, 'there is no mobile-money option');
  assert.deepEqual(c.points, { enabled: true, redeemThreshold: 100 });
  setSettings({ rewards: { enabled: false } });
  assert.equal((await (await call('GET', '/api/promotions/config')).json()).points.enabled, false);
});

test('apply → review → pay with points → live, with the whole trail visible to the applicant', async () => {
  assert.equal((await call('POST', '/api/promotions', PRODUCT, as('guest'))).status, 401);
  const created = await call('POST', '/api/promotions', PRODUCT, as('u1'));
  assert.equal(created.status, 201);
  const { application, events } = await created.json();
  assert.equal(application.status, 'pending_review');
  assert.deepEqual(events.map((e) => e.label), ['Application sent']);

  // not payable until an admin approves
  assert.equal((await call('POST', `/api/promotions/${application.id}/pay/points`, undefined, as('u1'))).status, 409);

  const ok = await call('POST', `/api/admin/promotions/${application.id}/approve`, { pointsCost: 80, note: 'Good photos' });
  assert.equal(ok.status, 200);
  const approvedApp = (await ok.json()).application;
  assert.deepEqual([approvedApp.status, approvedApp.pointsCost], ['approved', 80]);

  d.pointEntry.push({ id: 'seed', sessionId: 'u1', kind: 'earn', points: 150, status: 'available', createdAt: new Date(), note: '' });
  const detail = await (await call('POST', `/api/promotions/${application.id}/pay/points`, undefined, as('u1'))).json();
  assert.deepEqual([detail.application.status, detail.application.paidWith], ['active', 'points']);
  assert.deepEqual(detail.events.map((e) => e.type), ['submitted', 'approved', 'paid', 'activated']);
  assert.equal('payments' in detail, false);
  assert.equal(detail.points.available, 70);

  const mine = await (await call('GET', '/api/promotions', undefined, as('u1'))).json();
  assert.equal(mine.applications.length, 1);
  assert.equal((await (await call('GET', '/api/promotions', undefined, as('u2'))).json()).applications.length, 0);
  assert.equal((await call('GET', `/api/promotions/${application.id}`, undefined, as('u2'))).status, 404);
  const live = await (await call('GET', '/api/promotions/active')).json();
  assert.deepEqual(live.promotions.map((p) => p.title), ['Dining table']);
});

test('the retired payment routes are gone', async () => {
  const { application } = await (await call('POST', '/api/promotions', PRODUCT, as('u1'))).json();
  for (const [m, path] of [['POST', `/api/promotions/${application.id}/pay/momo`], ['POST', `/api/promotions/${application.id}/refresh`], ['GET', '/api/promotions/phone-hint?phone=0772123456']]) {
    const r = await call(m, path, m === 'GET' ? undefined : {}, as('u1'));
    assert.ok([404].includes(r.status), `${m} ${path} -> ${r.status}`);
  }
});

test('pay with points through the API once the threshold is reached', async () => {
  const { application } = await (await call('POST', '/api/promotions', PRODUCT, as('u1'))).json();
  await call('POST', `/api/admin/promotions/${application.id}/approve`, {});
  let detail = await (await call('GET', `/api/promotions/${application.id}`, undefined, as('u1'))).json();
  assert.equal(detail.points.canPay, false);
  const r = await call('POST', `/api/promotions/${application.id}/pay/points`, undefined, as('u1'));
  assert.equal(r.status, 409);
  assert.equal((await r.json()).code, 'BELOW_THRESHOLD');

  d.pointEntry.push({ id: 'seed', sessionId: 'u1', kind: 'earn', points: 130, status: 'available', createdAt: new Date(), note: '' });
  detail = await (await call('GET', `/api/promotions/${application.id}`, undefined, as('u1'))).json();
  assert.equal(detail.points.canPay, true);
  detail = await (await call('POST', `/api/promotions/${application.id}/pay/points`, undefined, as('u1'))).json();
  assert.deepEqual([detail.application.status, detail.application.paidWith], ['active', 'points']);
  assert.equal((await (await call('GET', '/api/points', undefined, as('u1'))).json()).balance.available, 30);
});

test('the applicant can cancel; the form is validated with plain messages', async () => {
  const bad = await call('POST', '/api/promotions', { ...PRODUCT, productUrl: 'https://not-connected.example/x' }, as('u1'));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /not on a connected shop/);
  const { application } = await (await call('POST', '/api/promotions', PRODUCT, as('u1'))).json();
  const c = await (await call('POST', `/api/promotions/${application.id}/cancel`, undefined, as('u1'))).json();
  assert.equal(c.application.status, 'cancelled');
});

// ------------------------------------------------------------ admin screens
test('admin: the review queue shows counts per status, and can search by reference, title or handle', async () => {
  await call('POST', '/api/promotions', PRODUCT, as('u1'));
  await call('POST', '/api/promotions', { ...PRODUCT, productUrl: 'https://shop.com/p/10', title: 'Armchair' }, as('u2'));
  const all = await (await call('GET', '/api/admin/promotions')).json();
  assert.equal(all.applications.length, 2);
  assert.equal(all.counts.pending_review, 2);
  assert.equal(all.applications[0].applicant.handle !== null, true);
  assert.equal((await (await call('GET', '/api/admin/promotions?q=armchair')).json()).applications.length, 1);
  assert.equal((await (await call('GET', '/api/admin/promotions?q=@creator1')).json()).applications.length, 1);
  assert.equal((await (await call('GET', '/api/admin/promotions?status=approved')).json()).applications.length, 0);
});

test('admin: review actions need the manage permission and leave an audit trail the applicant sees in plain words', async () => {
  const { application } = await (await call('POST', '/api/promotions', PRODUCT, as('u1'))).json();
  const viewOnly = { 'x-test-perms': 'promotions.view' };
  assert.equal((await call('GET', '/api/admin/promotions', undefined, viewOnly)).status, 200);
  assert.equal((await call('POST', `/api/admin/promotions/${application.id}/approve`, {}, viewOnly)).status, 403);
  assert.equal((await call('POST', `/api/admin/promotions/${application.id}/reject`, { reason: '' })).status, 400);
  assert.equal((await call('POST', `/api/admin/promotions/${application.id}/reject`, { reason: 'Photos are missing' })).status, 200);
  const detail = await (await call('GET', `/api/admin/promotions/${application.id}`)).json();
  assert.deepEqual(detail.events.map((e) => [e.type, e.actor]), [['submitted', 'applicant'], ['rejected', 'admin@piitrade']]);
  const mine = await (await call('GET', `/api/promotions/${application.id}`, undefined, as('u1'))).json();
  assert.equal(mine.events.at(-1).actor, 'Piitrade team');
  assert.equal(mine.application.reviewNote, 'Photos are missing');
});

test('admin: packages can be added and edited; one with applications can only be switched off', async () => {
  const made = await call('POST', '/api/admin/promotions/packages', { name: 'Week+', durationDays: 10, pointsCost: 120 });
  assert.equal(made.status, 201);
  const pkg = (await made.json()).package;
  assert.equal((await call('POST', '/api/admin/promotions/packages', { name: '', durationDays: 10, pointsCost: 1 })).status, 400);
  assert.equal((await call('POST', '/api/admin/promotions/packages', { name: 'Bad', durationDays: 0, pointsCost: 1 })).status, 400);
  assert.equal((await call('PATCH', `/api/admin/promotions/packages/${pkg.id}`, { pointsCost: 140 })).status, 200);
  assert.equal(d.promotionPackage.find((p) => p.id === pkg.id).pointsCost, 140);
  assert.equal((await call('POST', '/api/admin/promotions/packages', { name: 'Bad', durationDays: 3, pointsCost: -1 })).status, 400);
  assert.equal((await call('DELETE', `/api/admin/promotions/packages/${pkg.id}`)).status, 204);
  await call('POST', '/api/promotions', PRODUCT, as('u1'));
  assert.equal((await call('DELETE', '/api/admin/promotions/packages/p1')).status, 409);
});

test('admin: points — circulation, holders, ledger, and adjustments that need a reason', async () => {
  await sale(addClick()); // 5 pending for u1
  d.pointEntry.push({ id: 'g1', sessionId: 'u2', kind: 'earn', points: 40, status: 'available', createdAt: new Date(), note: '' });
  const sum = await (await call('GET', '/api/admin/points/summary')).json();
  assert.deepEqual([sum.outstanding, sum.pending, sum.issued], [40, 5, 45]);

  const adj = (body, headers) => call('POST', '/api/admin/points/adjust', body, headers);
  assert.equal((await adj({ handle: 'creator2', points: 10, note: '' })).status, 400);
  assert.equal((await adj({ handle: 'nobody', points: 10, note: 'x y z' })).status, 404);
  assert.equal((await adj({ handle: 'guest', points: 10, note: 'no account' })).status, 404);
  assert.equal((await adj({ handle: 'creator2', points: -50, note: 'correction' })).status, 409);
  assert.equal((await adj({ handle: '@creator2', points: 10, note: 'Contest prize' })).status, 201);
  assert.equal((await adj({ handle: 'creator2', points: 1, note: 'x y z' }, { 'x-test-perms': 'points.view' })).status, 403);
  assert.ok(d.notification.some((x) => x.recipientSessionId === 'u2' && /10 points were added/.test(x.commentText)));

  const holders = await (await call('GET', '/api/admin/points/holders')).json();
  assert.deepEqual(holders.holders.map((h) => [h.handle, h.available]), [['creator2', 50]]);
  const ledger = await (await call('GET', '/api/admin/points/ledger?q=creator2')).json();
  assert.equal(ledger.entries.length, 2);
  assert.ok(ledger.entries.some((e) => e.kind === 'adjust' && e.adminEmail === 'admin@piitrade' && e.creator === 'creator2'));
});

test('admin: release a held entry early or reverse it, and a reversed one cannot be reversed again', async () => {
  const s = await (await sale(addClick())).json();
  const entry = entryFor(s.conversionId);
  assert.equal((await call('POST', `/api/admin/points/entries/${entry.id}/reverse`, { note: '' })).status, 400);
  assert.equal((await call('POST', `/api/admin/points/entries/${entry.id}/release`)).status, 200);
  assert.equal(entry.status, 'available');
  assert.equal((await call('POST', `/api/admin/points/entries/${entry.id}/release`)).status, 409, 'already available');
  const r = await (await call('POST', `/api/admin/points/entries/${entry.id}/reverse`, { note: 'Suspected fraud' })).json();
  assert.equal(r.clawedBack, 5);
  assert.deepEqual(await (await call('POST', `/api/admin/points/entries/${entry.id}/reverse`, { note: 'again' })).json(), { voided: 0, clawedBack: 0 });
});

// ---- Daily check-in ----
const checkin = require('../dist/lib/rewards/checkin');
const RULES = { enabled: true, dailyPoints: 1, streakDays: 7, streakBonus: 5 };

test('check-in: the day is the Kampala day (UTC+3)', () => {
  assert.equal(checkin.dayKeyFor(new Date('2026-12-20T20:59:59Z')), '2026-12-20');
  assert.equal(checkin.dayKeyFor(new Date('2026-12-20T21:00:00Z')), '2026-12-21');
  assert.equal(checkin.previousDayKey('2026-03-01'), '2026-02-28');
});

test('check-in: bonus lands on every streakDays-th day, none when streakDays is 0', () => {
  assert.equal(checkin.pointsForStreakDay(6, RULES), 1);
  assert.equal(checkin.pointsForStreakDay(7, RULES), 6);
  assert.equal(checkin.pointsForStreakDay(14, RULES), 6);
  assert.equal(checkin.pointsForStreakDay(7, { ...RULES, streakDays: 0 }), 1);
});

test('check-in: state reports streak, what is next and days to the bonus', () => {
  const now = new Date('2026-12-21T09:00:00Z');
  let st = checkin.computeState(null, RULES, now);
  assert.deepEqual([st.streak, st.checkedInToday, st.nextPoints, st.daysToBonus], [0, false, 1, 7]);
  st = checkin.computeState({ dayKey: '2026-12-20', streak: 6 }, RULES, now);
  assert.deepEqual([st.streak, st.nextPoints, st.daysToBonus], [6, 6, 1]);
  st = checkin.computeState({ dayKey: '2026-12-19', streak: 6 }, RULES, now); // missed a day
  assert.deepEqual([st.streak, st.nextPoints], [0, 1]);
  st = checkin.computeState({ dayKey: '2026-12-21', streak: 3 }, RULES, now);
  assert.deepEqual([st.checkedInToday, st.streak, st.nextPoints], [true, 3, 0]);
});

test('check-in: POST credits once a day, usable at once, and a second tap is a 409', async () => {
  const r1 = await call('POST', '/api/points/check-in', undefined, as('u1'));
  assert.equal(r1.status, 201);
  const b1 = await r1.json();
  assert.equal(b1.earned, 1);
  assert.equal(b1.state.checkedInToday, true);
  const r2 = await call('POST', '/api/points/check-in', undefined, as('u1'));
  assert.equal(r2.status, 409);
  assert.equal((await r2.json()).code, 'ALREADY_CHECKED_IN');
  const pts = await (await call('GET', '/api/points', undefined, as('u1'))).json();
  assert.equal(pts.balance.available, 1);
  assert.equal(pts.checkIn.checkedInToday, true);
  // another person is unaffected
  assert.equal((await call('POST', '/api/points/check-in', undefined, as('u2'))).status, 201);
});

test('check-in: consecutive day continues the streak, a gap restarts it', async () => {
  const now = new Date();
  const today = checkin.dayKeyFor(now);
  d.pointEntry.push({ id: 'old', sessionId: 'u1', kind: 'earn', points: 1, status: 'available', dayKey: checkin.previousDayKey(today), streak: 6, note: '', createdAt: new Date() });
  const b = await (await call('POST', '/api/points/check-in', undefined, as('u1'))).json();
  assert.equal(b.earned, 6); // day 7 = 1 + 5 bonus
  assert.equal(b.state.streak, 7);
  d.pointEntry.push({ id: 'gap', sessionId: 'u2', kind: 'earn', points: 1, status: 'available', dayKey: checkin.previousDayKey(checkin.previousDayKey(today)), streak: 9, note: '', createdAt: new Date() });
  const g = await (await call('POST', '/api/points/check-in', undefined, as('u2'))).json();
  assert.equal(g.state.streak, 1);
});

test('check-in: guests are refused, and the switch turns it off', async () => {
  assert.equal((await call('POST', '/api/points/check-in', undefined, as('guest'))).status, 401);
  setSettings({ checkIn: { enabled: false } });
  assert.equal((await call('POST', '/api/points/check-in', undefined, as('u1'))).status, 403);
  setSettings({ rewards: { enabled: false } });
  assert.equal((await call('POST', '/api/points/check-in', undefined, as('u1'))).status, 403);
});

test('check-in: settings validate ranges and refuse an on-but-worthless config', () => {
  const s = settings.applySettingsPatch(settings.DEFAULT_SETTINGS, { checkIn: { dailyPoints: 2, streakDays: 5, streakBonus: 10 } });
  assert.deepEqual(s.checkIn, { enabled: true, dailyPoints: 2, streakDays: 5, streakBonus: 10 });
  assert.throws(() => settings.applySettingsPatch(settings.DEFAULT_SETTINGS, { checkIn: { dailyPoints: -1 } }));
  assert.throws(() => settings.applySettingsPatch(settings.DEFAULT_SETTINGS, { checkIn: { dailyPoints: 0, streakBonus: 0 } }));
  assert.throws(() => settings.applySettingsPatch(settings.DEFAULT_SETTINGS, { checkIn: 'x' }));
});
