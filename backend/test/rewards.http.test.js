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
const ALL = ['promotions.view', 'promotions.manage', 'payments.view', 'payments.manage', 'points.view', 'points.manage'];
const asAdmin = (req) => { req.admin = { email: 'admin@piitrade', role: 'PRIMARY', permissions: (req.header('x-test-perms') ?? ALL.join(',')).split(',').filter(Boolean) }; };
stub('../dist/middleware/requireAdmin', {
  requireAdmin: (req, _s, n) => { asAdmin(req); n(); },
  requirePermission: (perm) => (req, res, n) => { asAdmin(req); return req.admin.permissions.includes(perm) ? n() : res.status(403).json({ error: 'no permission' }); },
});

require('express-async-errors');
const express = require('express');
const { signPostback, hashId } = require('../dist/lib/shops/attribution');
const settings = require('../dist/lib/core/settings');
const momo = require('../dist/lib/momo');
const promos = require('../dist/lib/rewards/promotions');

let statusFor = async () => ({ status: 'pending' });
momo._setProvider({ name: 'mtn', isConfigured: () => true, requestPayment: async () => ({}), getStatus: async (p) => statusFor(p) });
momo._setProvider({ name: 'airtel', isConfigured: () => false, requestPayment: async () => ({}), getStatus: async () => ({ status: 'pending' }) });

let server, base;
before(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
  app.use('/api/attribution', require('../dist/routes/attribution').default);
  app.use('/api/points', require('../dist/routes/points').default);
  app.use('/api/promotions', require('../dist/routes/promotions').default);
  app.use('/api/payments', require('../dist/routes/payments').default);
  app.use('/api/admin/promotions', require('../dist/routes/admin/promotions').default);
  app.use('/api/admin/payments', require('../dist/routes/admin/payments').default);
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
  statusFor = async () => ({ status: 'pending' });
  d.site.push({ id: 's1', slug: 'shop', name: 'Shop', baseUrl: 'https://shop.com', active: true, currency: 'UGX', unitsPerPoint: 0, postbackSecret: 'sec-123' });
  d.promotionPackage.push({ id: 'p1', name: 'Starter', description: '', durationDays: 7, feeUgx: 20000, pointsCost: 100, active: true, sortOrder: 1 });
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

// ------------------------------------------------------------ applying, paying, following up
const PRODUCT = { productUrl: 'https://shop.com/p/9', title: 'Dining table', description: 'Solid mahogany', packageId: 'p1' };

test('the public config tells the app what it can offer', async () => {
  const c = await (await call('GET', '/api/promotions/config')).json();
  assert.equal(c.enabled, true);
  assert.deepEqual(c.packages.map((p) => [p.name, p.feeUgx, p.pointsCost]), [['Starter', 20000, 100]]);
  assert.deepEqual(c.networks, { mtn: true, airtel: false }, 'Airtel is not set up in this test');
  assert.equal(c.points.redeemThreshold, 100);
  setSettings({ promotions: { mtn: false } });
  assert.equal((await (await call('GET', '/api/promotions/config')).json()).networks.mtn, false);
});

test('apply → review → pay by mobile money → live, with the whole trail visible to the applicant', async () => {
  assert.equal((await call('POST', '/api/promotions', PRODUCT, as('guest'))).status, 401);
  const created = await call('POST', '/api/promotions', PRODUCT, as('u1'));
  assert.equal(created.status, 201);
  const { application, events } = await created.json();
  assert.equal(application.status, 'pending_review');
  assert.deepEqual(events.map((e) => e.label), ['Application sent']);

  // not payable until an admin approves
  assert.equal((await call('POST', `/api/promotions/${application.id}/pay/momo`, { network: 'mtn', phone: '0772123456' }, as('u1'))).status, 409);

  const ok = await call('POST', `/api/admin/promotions/${application.id}/approve`, { note: 'Good photos' });
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).application.status, 'approved');

  const started = await call('POST', `/api/promotions/${application.id}/pay/momo`, { network: 'mtn', phone: '+256 772 123 456' }, as('u1'));
  assert.equal(started.status, 202);
  const body = await started.json();
  assert.equal(body.payment.status, 'pending');
  assert.equal(body.payment.phone, '+256 7** *** 456');
  assert.ok(!JSON.stringify(body).includes('256772123456'));

  let detail = await (await call('POST', `/api/promotions/${application.id}/refresh`, undefined, as('u1'))).json();
  assert.equal(detail.application.status, 'approved', 'still waiting for the PIN');

  statusFor = async () => ({ status: 'successful', providerRef: 'FT-1' });
  detail = await (await call('POST', `/api/promotions/${application.id}/refresh`, undefined, as('u1'))).json();
  assert.equal(detail.application.status, 'active');
  assert.equal(detail.application.paidWith, 'momo');
  assert.deepEqual(detail.events.map((e) => e.type), ['submitted', 'approved', 'payment_started', 'paid', 'activated']);
  assert.equal(detail.payments[0].status, 'successful');

  const mine = await (await call('GET', '/api/promotions', undefined, as('u1'))).json();
  assert.equal(mine.applications.length, 1);
  assert.equal((await (await call('GET', '/api/promotions', undefined, as('u2'))).json()).applications.length, 0);
  assert.equal((await call('GET', `/api/promotions/${application.id}`, undefined, as('u2'))).status, 404);
  const live = await (await call('GET', '/api/promotions/active')).json();
  assert.deepEqual(live.promotions.map((p) => p.title), ['Dining table']);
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

// ------------------------------------------------------------ MTN / Airtel callbacks
test('callbacks only trigger a re-check, need the right token, and never settle by themselves', async () => {
  const { application } = await (await call('POST', '/api/promotions', PRODUCT, as('u1'))).json();
  await call('POST', `/api/admin/promotions/${application.id}/approve`, {});
  const { payment } = await (await call('POST', `/api/promotions/${application.id}/pay/momo`, { network: 'mtn', phone: '0772123456' }, as('u1'))).json();
  const url = (token) => `/api/payments/callback/mtn/${payment.id}/${token}`;
  assert.equal((await call('POST', url('f'.repeat(32)), { status: 'SUCCESSFUL' })).status, 403);
  assert.equal(d.momoPayment[0].status, 'pending');

  // a forged "SUCCESSFUL" body with a valid token still changes nothing unless the provider agrees
  assert.equal((await call('POST', url(momo.callbackToken(payment.id)), { status: 'SUCCESSFUL' })).status, 200);
  assert.equal(d.momoPayment[0].status, 'pending');
  statusFor = async () => ({ status: 'successful', providerRef: 'CB' });
  assert.equal((await call('PUT', url(momo.callbackToken(payment.id)), { status: 'SUCCESSFUL' })).status, 200);
  assert.equal(d.momoPayment[0].status, 'successful');
  assert.equal((await call('GET', url(momo.callbackToken(payment.id)))).status, 405);

  // Airtel names the transaction in the body
  assert.equal((await call('POST', `/api/payments/callback/airtel/${momo.callbackToken('airtel')}`, { transaction: { id: 'unknown', status_code: 'TS' } })).status, 200);
  assert.equal((await call('POST', '/api/payments/callback/airtel/bad', { transaction: { id: payment.id } })).status, 403);
});

// ------------------------------------------------------------ admin screens
async function liveApplication() {
  const { application } = await (await call('POST', '/api/promotions', PRODUCT, as('u1'))).json();
  await call('POST', `/api/admin/promotions/${application.id}/approve`, {});
  await call('POST', `/api/promotions/${application.id}/pay/momo`, { network: 'mtn', phone: '0772123456' }, as('u1'));
  return application;
}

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
  const made = await call('POST', '/api/admin/promotions/packages', { name: 'Week+', durationDays: 10, feeUgx: 25000, pointsCost: 120 });
  assert.equal(made.status, 201);
  const pkg = (await made.json()).package;
  assert.equal((await call('POST', '/api/admin/promotions/packages', { name: '', durationDays: 10, feeUgx: 1 })).status, 400);
  assert.equal((await call('POST', '/api/admin/promotions/packages', { name: 'Bad', durationDays: 0, feeUgx: 1 })).status, 400);
  assert.equal((await call('PATCH', `/api/admin/promotions/packages/${pkg.id}`, { feeUgx: 22000 })).status, 200);
  assert.equal(d.promotionPackage.find((p) => p.id === pkg.id).feeUgx, 22000);
  assert.equal((await call('DELETE', `/api/admin/promotions/packages/${pkg.id}`)).status, 204);
  await call('POST', '/api/promotions', PRODUCT, as('u1'));
  assert.equal((await call('DELETE', '/api/admin/promotions/packages/p1')).status, 409);
});

test('admin: payment history filters, search by number, the summary, and the phone is masked without the manage permission', async () => {
  const app = await liveApplication();
  const list = await (await call('GET', '/api/admin/payments')).json();
  assert.equal(list.payments.length, 1);
  assert.equal(list.payments[0].phone, '256772123456');
  assert.equal(list.payments[0].application.ref, app.ref);
  assert.equal(list.payments[0].payer.handle, 'creator1');
  const masked = await (await call('GET', '/api/admin/payments', undefined, { 'x-test-perms': 'payments.view' })).json();
  assert.equal(masked.payments[0].phone, '+256 7** *** 456');
  assert.equal((await call('GET', '/api/admin/payments/setup', undefined, { 'x-test-perms': 'payments.view' })).status, 403);

  assert.equal((await (await call('GET', '/api/admin/payments?status=failed')).json()).payments.length, 0);
  assert.equal((await (await call('GET', '/api/admin/payments?provider=mtn&status=pending')).json()).payments.length, 1);
  assert.equal((await (await call('GET', '/api/admin/payments?q=0772%20123%20456')).json()).payments.length, 1, 'search by phone number, any format');
  assert.equal((await (await call('GET', `/api/admin/payments?q=${list.payments[0].ref}`)).json()).payments.length, 1);

  const sum = await (await call('GET', '/api/admin/payments/summary')).json();
  assert.deepEqual([sum.waiting, sum.collected.today.count, sum.needsFollowUp], [1, 0, 0]);
  statusFor = async () => ({ status: 'successful', providerRef: 'X' });
  await call('POST', `/api/admin/payments/${list.payments[0].id}/recheck`);
  const after = await (await call('GET', '/api/admin/payments/summary')).json();
  assert.deepEqual([after.waiting, after.collected.today.count, after.collected.today.amountUgx, after.successRate30d], [0, 1, 20000, 100]);
  assert.deepEqual(after.byProvider, [{ provider: 'mtn', amountUgx: 20000, count: 1 }]);
});

test('admin: one payment shows its full trail, and a lost confirmation can be recorded by hand', async () => {
  await liveApplication();
  const id = d.momoPayment[0].id;
  statusFor = async () => ({ status: 'failed', code: 'EXPIRED' });
  await call('POST', `/api/admin/payments/${id}/recheck`);
  const manual = await call('POST', `/api/admin/payments/${id}/mark-received`, { note: '' });
  assert.equal(manual.status, 400);
  assert.equal((await call('POST', `/api/admin/payments/${id}/mark-received`, { providerRef: 'STMT-9', note: 'On the statement' }, { 'x-test-perms': 'payments.view' })).status, 403);
  assert.equal((await call('POST', `/api/admin/payments/${id}/mark-received`, { providerRef: 'STMT-9', note: 'On the statement' })).status, 200);
  const one = await (await call('GET', `/api/admin/payments/${id}`)).json();
  assert.equal(one.payment.status, 'successful');
  assert.deepEqual(one.events.map((e) => e.type), ['created', 'request_sent', 'status_check', 'failed', 'marked_received']);
  assert.equal(one.events.at(-1).actor, 'admin@piitrade');
  assert.equal(d.promotionApplication[0].status, 'active');
});

test('admin: the follow-up queue lists payments that need a human and clears when resolved', async () => {
  const app = await liveApplication();
  const id = d.momoPayment[0].id;
  d.promotionApplication.find((a) => a.id === app.id).status = 'cancelled'; // admin cancelled while the payer was approving
  statusFor = async () => ({ status: 'successful', providerRef: 'LATE' });
  await call('POST', `/api/admin/payments/${id}/recheck`);
  const queue = await (await call('GET', '/api/admin/payments?followUp=1')).json();
  assert.equal(queue.payments.length, 1);
  assert.match(queue.payments[0].followUp, /Refund UGX 20,000/);
  assert.equal((await (await call('GET', '/api/admin/payments/summary')).json()).needsFollowUp, 1);
  assert.equal((await call('POST', `/api/admin/payments/${id}/resolve`, { note: 'Refunded via MTN' })).status, 200);
  assert.equal((await (await call('GET', '/api/admin/payments?followUp=1')).json()).payments.length, 0);
});

test('admin: the CSV export is neutralised against spreadsheet formulas and logs who exported', async () => {
  await liveApplication();
  d.momoPayment[0].failureReason = '=HYPERLINK("http://evil","x")';
  const r = await call('GET', '/api/admin/payments/export.csv');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /piitrade-payments-\d{4}-\d{2}-\d{2}\.csv/);
  const text = await r.text();
  const [head, row] = text.split('\r\n');
  assert.match(head, /^Reference,Created,Settled,Provider,Phone,Amount \(UGX\)/);
  assert.ok(row.includes(`"'=HYPERLINK(""http://evil"",""x"")"`), row);
  assert.ok(row.includes('256772123456'));
  const masked = await (await call('GET', '/api/admin/payments/export.csv', undefined, { 'x-test-perms': 'payments.view' })).text();
  assert.ok(!masked.includes('256772123456'));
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
