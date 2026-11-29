const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeDb } = require('./support/fakeDb');

const fx = createFakeDb();
fx.install();

const points = require('../dist/lib/rewards/points');
const promos = require('../dist/lib/rewards/promotions');
const pays = require('../dist/lib/rewards/payments');
const momo = require('../dist/lib/momo');
const { ProviderError } = require('../dist/lib/momo/types');
const { mapMtnStatus } = require('../dist/lib/momo/mtn');
const { mapAirtelStatus } = require('../dist/lib/momo/airtel');
const settings = require('../dist/lib/core/settings');

const DAY = 86_400_000;
const URL1 = 'https://shop.com/p/1';
const URL2 = 'https://shop.com/p/2';
const failsWith = (status, code) => (e) => e.status === status && (code === undefined || e.code === code);

// ---- a controllable stand-in for MTN
let requests, statusFor, requestBehaviour;
momo._setProvider({
  name: 'mtn',
  isConfigured: () => true,
  requestPayment: async (r) => { requests.push(r); return requestBehaviour(r); },
  getStatus: async (p) => statusFor(p),
});

function setSettings(patch) {
  fx.db.appSetting.length = 0;
  if (patch) fx.db.appSetting.push({ key: 'site', value: JSON.stringify(patch), updatedAt: new Date(), updatedBy: 't' });
  settings.clearSettingsCache();
}

beforeEach(() => {
  fx.reset();
  setSettings(null);
  requests = [];
  requestBehaviour = async () => ({});
  statusFor = async () => ({ status: 'pending' });
  const d = fx.db;
  d.site.push({ id: 's1', slug: 'shop', name: 'Shop', baseUrl: 'https://shop.com', active: true, currency: 'UGX' });
  d.promotionPackage.push({ id: 'p1', name: 'Starter', description: '', durationDays: 7, feeUgx: 20000, pointsCost: 100, active: true, sortOrder: 1 });
  d.sessionProfile.push({ id: 'sp1', sessionId: 'u1', handle: 'creator1', userId: 'usr1' }, { id: 'sp2', sessionId: 'u2', handle: 'creator2', userId: 'usr2' });
});

const give = (sessionId, n, status = 'available') => fx.db.pointEntry.push({ id: `seed_${fx.db.pointEntry.length}`, sessionId, kind: 'earn', points: n, status, createdAt: new Date(), availableAt: null, conversionId: null, refEntryId: null, applicationId: null, note: 'seed' });
const balance = (s) => points.getBalance(fx.prisma, s);
const apply = (o = {}) => promos.createApplication(o.session ?? 'u1', { productUrl: o.url ?? URL1, title: o.title ?? 'Red sofa', description: 'Barely used', packageId: 'p1' });
const approved = async (o = {}, approval = {}) => promos.approve((await apply(o)).id, 'admin@piitrade', approval);
const appRow = (id) => fx.db.promotionApplication.find((a) => a.id === id);
const eventTypes = (id) => fx.db.promotionEvent.filter((e) => e.applicationId === id).map((e) => e.type);
const notes = (s) => fx.db.notification.filter((n) => n.recipientSessionId === s).map((n) => n.commentText);

// =========================================================== points: pure rules

test('points per sale: floor of order value ÷ units per point, never below the minimum (starts at 1), capped if set', () => {
  const sale = (ugx, o = {}) => points.pointsForSale({ amountMinor: BigInt(ugx * 100), unitsPerPoint: 10000, min: 1, max: 0, ...o });
  assert.equal(sale(500), 1, 'a tiny order still earns the 1-point minimum');
  assert.equal(sale(9999), 1);
  assert.equal(sale(10000), 1);
  assert.equal(sale(25000), 2, 'rounds down');
  assert.equal(sale(250000), 25);
  assert.equal(sale(250000, { max: 10 }), 10, 'cap');
  assert.equal(sale(500, { min: 3 }), 3, 'admin-raised minimum');
  assert.equal(points.effectiveUnitsPerPoint(0, 10000), 10000, 'shop rate 0 → global default');
  assert.equal(points.effectiveUnitsPerPoint(2500, 10000), 2500, 'a shop can set its own');
});

test('using points needs BOTH the admin threshold and the price', () => {
  assert.deepEqual(points.checkRedeemable(150, 100, 100), { ok: true });
  assert.equal(points.checkRedeemable(99, 50, 100).code, 'BELOW_THRESHOLD');
  assert.equal(points.checkRedeemable(120, 150, 100).code, 'NOT_ENOUGH_POINTS');
  assert.equal(points.checkRedeemable(5, 5, 0).ok, true, 'threshold 0 = no threshold');
});

// =========================================================== points: ledger

test('earned points wait on hold, then become spendable; the balance is always derived from ledger lines', async () => {
  await points.creditEarn(fx.prisma, { sessionId: 'u1', points: 5, conversionId: 'c1', holdDays: 7, note: 'sale' });
  await points.creditEarn(fx.prisma, { sessionId: 'u1', points: 2, conversionId: 'c2', holdDays: 0, note: 'sale' });
  let b = await balance('u1');
  assert.deepEqual([b.available, b.pending, b.lifetimeEarned], [2, 5, 7]);

  assert.equal(await points.releaseDuePoints(fx.prisma, 'u1'), 0, 'hold not over yet');
  fx.db.pointEntry.find((e) => e.conversionId === 'c1').availableAt = new Date(Date.now() - 1000);
  assert.equal(await points.releaseDuePoints(fx.prisma, 'u1'), 1);
  b = await balance('u1');
  assert.deepEqual([b.available, b.pending], [7, 0]);
  assert.equal((await balance('u2')).available, 0, 'other people are unaffected');
});

test('one sale can only ever credit once (conversionId is unique)', async () => {
  await points.creditEarn(fx.prisma, { sessionId: 'u1', points: 5, conversionId: 'c1', holdDays: 0, note: '' });
  await assert.rejects(points.creditEarn(fx.prisma, { sessionId: 'u1', points: 5, conversionId: 'c1', holdDays: 0, note: '' }), (e) => e.code === 'P2002');
  assert.equal((await balance('u1')).available, 5);
});

test('spending: refused below the threshold and above the balance, allowed otherwise', async () => {
  give('u1', 60);
  const spend = (n, threshold = 100) => fx.prisma.$transaction((tx) => points.spendPoints(tx, { sessionId: 'u1', points: n, threshold, applicationId: 'a', note: '' }));
  await assert.rejects(spend(50), failsWith(409, 'BELOW_THRESHOLD'));
  await assert.rejects(spend(80, 0), failsWith(409, 'NOT_ENOUGH_POINTS'));
  assert.equal((await balance('u1')).available, 60, 'refusals changed nothing');
  await spend(50, 0);
  assert.equal((await balance('u1')).available, 10);
  await assert.rejects(spend(0, 0), failsWith(400));
});

test('two spends at once cannot overspend: the balance is checked inside the transaction', async () => {
  give('u1', 100);
  const spend = () => fx.prisma.$transaction((tx) => points.spendPoints(tx, { sessionId: 'u1', points: 100, threshold: 100, applicationId: 'a', note: '' }));
  const results = await Promise.allSettled([spend(), spend()]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal((await balance('u1')).available, 0);
});

test('a refunded sale: held points are voided, spendable points are clawed back, and doing it twice changes nothing', async () => {
  const held = await points.creditEarn(fx.prisma, { sessionId: 'u1', points: 5, conversionId: 'c1', holdDays: 7, note: '' });
  assert.deepEqual(await fx.prisma.$transaction((tx) => points.reverseEarnForConversion(tx, 'c1', 'refund')), { voided: 5, clawedBack: 0 });
  assert.deepEqual([(await balance('u1')).pending, (await balance('u1')).available], [0, 0]);
  assert.equal(fx.db.pointEntry.find((e) => e.id === held.id).status, 'void');

  await points.creditEarn(fx.prisma, { sessionId: 'u1', points: 8, conversionId: 'c2', holdDays: 0, note: '' });
  assert.deepEqual(await fx.prisma.$transaction((tx) => points.reverseEarnForConversion(tx, 'c2', 'refund')), { voided: 0, clawedBack: 8 });
  assert.equal((await balance('u1')).available, 0);
  assert.deepEqual(await fx.prisma.$transaction((tx) => points.reverseEarnForConversion(tx, 'c2', 'refund')), { voided: 0, clawedBack: 0 }, 'second reversal is a no-op');
  assert.equal(fx.db.pointEntry.filter((e) => e.kind === 'reversal').length, 1);
  assert.deepEqual(await fx.prisma.$transaction((tx) => points.reverseEarnForConversion(tx, 'nope', 'x')), { voided: 0, clawedBack: 0 });
});

test('a refund after the points were spent leaves a negative balance (a clawback is never lost)', async () => {
  await points.creditEarn(fx.prisma, { sessionId: 'u1', points: 120, conversionId: 'c1', holdDays: 0, note: '' });
  await fx.prisma.$transaction((tx) => points.spendPoints(tx, { sessionId: 'u1', points: 100, threshold: 100, applicationId: 'a', note: '' }));
  await fx.prisma.$transaction((tx) => points.reverseEarnForConversion(tx, 'c1', 'refund'));
  assert.equal((await balance('u1')).available, -100);
});

test('admin adjustments need a reason and can never push the balance below zero', async () => {
  give('u1', 10);
  const adj = (n, note = 'goodwill') => fx.prisma.$transaction((tx) => points.adjustPoints(tx, { sessionId: 'u1', points: n, note, adminEmail: 'a@x' }));
  await assert.rejects(adj(5, ''), failsWith(400));
  await assert.rejects(adj(0), failsWith(400));
  await assert.rejects(adj(-11), failsWith(409));
  await adj(5);
  await adj(-15);
  assert.equal((await balance('u1')).available, 0);
});

test('a spend can be refunded once', async () => {
  give('u1', 100);
  const spend = await fx.prisma.$transaction((tx) => points.spendPoints(tx, { sessionId: 'u1', points: 100, threshold: 0, applicationId: 'a', note: '' }));
  assert.ok(await points.refundSpend(fx.prisma, spend, 'cancelled'));
  assert.equal(await points.refundSpend(fx.prisma, spend, 'cancelled'), null);
  const b = await balance('u1');
  assert.deepEqual([b.available, b.lifetimeSpent], [100, 0]);
});

// =========================================================== settings

test('rewards and promotion settings are validated as a whole', () => {
  const base = settings.DEFAULT_SETTINGS;
  assert.equal(base.rewards.minPointsPerSale, 1, 'points start at 1');
  assert.equal(settings.applySettingsPatch(base, { rewards: { redeemThreshold: 250 } }).rewards.redeemThreshold, 250);
  assert.throws(() => settings.applySettingsPatch(base, { rewards: { unitsPerPoint: 0 } }), /rewards\.unitsPerPoint/);
  assert.throws(() => settings.applySettingsPatch(base, { rewards: { minPointsPerSale: 0 } }), /rewards\.minPointsPerSale/);
  assert.throws(() => settings.applySettingsPatch(base, { rewards: { minPointsPerSale: 5, maxPointsPerSale: 3 } }), /cannot be lower/);
  assert.equal(settings.applySettingsPatch(base, { rewards: { maxPointsPerSale: 0 } }).rewards.maxPointsPerSale, 0, '0 = no cap');
  assert.throws(() => settings.applySettingsPatch(base, { rewards: { holdDays: 'soon' } }), /rewards\.holdDays/);
  assert.throws(() => settings.applySettingsPatch(base, { promotions: { payWindowHours: 0 } }), /payWindowHours/);
  assert.throws(() => settings.applySettingsPatch(base, { promotions: { mtn: 'yes' } }), /promotions\.mtn/);
});

// =========================================================== phone numbers and provider answers

test('Uganda numbers are normalised, validated and masked', () => {
  for (const ok of ['0772123456', '772123456', '256772123456', '+256 772 123 456', '0772-123-456']) assert.equal(momo.normalizeUgMsisdn(ok), '256772123456', ok);
  for (const bad of ['', '12345', '0372123456', '+254712345678', '07721234567', 'abc', null, 772123456789]) assert.equal(momo.normalizeUgMsisdn(bad), null, String(bad));
  assert.equal(momo.maskMsisdn('256772123456'), '+256 7** *** 456');
  assert.equal(momo.guessNetwork('256772123456'), 'mtn');
  assert.equal(momo.guessNetwork('256752123456'), 'airtel');
  assert.equal(momo.guessNetwork('256742123456'), null, 'unknown prefixes give no hint');
});

test('provider status answers map to our three states', () => {
  assert.deepEqual(mapMtnStatus({ status: 'SUCCESSFUL', financialTransactionId: 99 }), { status: 'successful', providerRef: '99' });
  assert.equal(mapMtnStatus({ status: 'PENDING' }).status, 'pending');
  const failed = mapMtnStatus({ status: 'FAILED', reason: { code: 'NOT_ENOUGH_FUNDS', message: 'no funds' } });
  assert.deepEqual([failed.status, failed.code], ['failed', 'NOT_ENOUGH_FUNDS']);
  assert.equal(mapMtnStatus({ status: 'FAILED', reason: 'APPROVAL_REJECTED' }).code, 'APPROVAL_REJECTED');
  assert.equal(mapMtnStatus({}).status, 'pending', 'anything unknown keeps waiting');
  assert.equal(mapAirtelStatus('TS', '', 'MP1').status, 'successful');
  assert.equal(mapAirtelStatus('TF').status, 'failed');
  assert.equal(mapAirtelStatus('TIP').status, 'pending');
  assert.equal(mapAirtelStatus('TA').status, 'pending', 'ambiguous is not treated as failed');
});

test('callback tokens verify only for their own subject', () => {
  const t = momo.callbackToken('pay-1');
  assert.ok(momo.verifyCallbackToken('pay-1', t));
  assert.ok(!momo.verifyCallbackToken('pay-2', t));
  assert.ok(!momo.verifyCallbackToken('pay-1', 'x'.repeat(32)));
  assert.ok(!momo.verifyCallbackToken('pay-1', ''));
});

// =========================================================== promotions: applying and review

test('applying: the product must be on a connected shop, with a real package and a clear title', async () => {
  const app = await apply();
  assert.match(app.ref, /^PR-[A-Z2-9]{6}$/);
  assert.equal(app.status, 'pending_review');
  assert.deepEqual(eventTypes(app.id), ['submitted']);
  await assert.rejects(apply({ url: 'https://elsewhere.example/p/1' }), failsWith(400));
  await assert.rejects(apply({ url: 'not a link' }), failsWith(400));
  await assert.rejects(promos.createApplication('u1', { productUrl: URL2, title: 'ab', packageId: 'p1' }), failsWith(400));
  await assert.rejects(promos.createApplication('u1', { productUrl: URL2, title: 'Fine title', packageId: 'nope' }), failsWith(400));
  fx.db.promotionPackage[0].active = false;
  await assert.rejects(apply({ url: URL2 }), failsWith(400), 'an inactive package cannot be chosen');
});

test('one open application per product per person, and a cap on how many wait at once', async () => {
  await apply();
  await assert.rejects(apply(), failsWith(409, 'DUPLICATE_APPLICATION'));
  await apply({ url: URL2, session: 'u2' }); // a different person may apply for another product
  setSettings({ promotions: { maxOpenPerUser: 2 } });
  await apply({ url: 'https://shop.com/p/3' });
  await assert.rejects(apply({ url: 'https://shop.com/p/4' }), failsWith(429, 'TOO_MANY_OPEN'));
});

test('promotions can be switched off by the admin', async () => {
  setSettings({ promotions: { enabled: false } });
  await assert.rejects(apply(), failsWith(503, 'PROMOTIONS_OFF'));
});

test('approval quotes the fee and a payment deadline; rejection needs a reason; each can happen once', async () => {
  const a = await apply();
  await assert.rejects(promos.reject(a.id, 'admin', ''), failsWith(400));
  const ok = await promos.approve(a.id, 'admin@piitrade', { note: 'Looks good' });
  assert.equal(ok.status, 'approved');
  assert.deepEqual([ok.feeUgx, ok.pointsCost], [20000, 100]);
  assert.ok(Math.abs(ok.payBy.getTime() - (Date.now() + 72 * 3600_000)) < 60_000, 'default 72 h to pay');
  assert.ok(notes('u1').some((t) => /approved/.test(t) && /UGX 20,000/.test(t) && /100 points/.test(t)));
  await assert.rejects(promos.approve(a.id, 'admin', {}), failsWith(409));
  await assert.rejects(promos.reject(a.id, 'admin', 'too late'), failsWith(409));

  const b = await apply({ url: URL2 });
  await promos.reject(b.id, 'admin', 'Photos are missing');
  assert.equal(appRow(b.id).status, 'rejected');
  assert.ok(notes('u1').some((t) => /not approved: Photos are missing/.test(t)));
});

test('an admin can change the quoted fee and points price; bad numbers are refused', async () => {
  const a = await apply();
  await assert.rejects(promos.approve(a.id, 'admin', { feeUgx: -5 }), failsWith(400));
  await assert.rejects(promos.approve(a.id, 'admin', { feeUgx: 1.5 }), failsWith(400));
  const ok = await promos.approve(a.id, 'admin', { feeUgx: 15000, pointsCost: 60 });
  assert.deepEqual([ok.feeUgx, ok.pointsCost], [15000, 60]);
});

test('a free promotion (fee 0) goes live straight away', async () => {
  const live = await approved({}, { feeUgx: 0 });
  assert.equal(live.status, 'active');
  assert.equal(live.paidWith, 'free');
  assert.equal(Math.round((live.endsAt - live.startsAt) / DAY), 7);
  assert.deepEqual(eventTypes(live.id), ['submitted', 'approved', 'paid', 'activated']);
});

test('the applicant can cancel before paying, but not while a payment is in progress', async () => {
  const a = await approved();
  await assert.rejects(promos.cancelByApplicant(a.id, 'u2'), failsWith(404), 'not your application');
  fx.db.momoPayment.push({ id: 'pay1', ref: 'PV-X', applicationId: a.id, sessionId: 'u1', status: 'pending' });
  await assert.rejects(promos.cancelByApplicant(a.id, 'u1'), failsWith(409, 'PAYMENT_IN_PROGRESS'));
  fx.db.momoPayment[0].status = 'failed';
  assert.equal((await promos.cancelByApplicant(a.id, 'u1')).status, 'cancelled');
  await assert.rejects(promos.cancelByApplicant(a.id, 'u1'), failsWith(409));
});

// =========================================================== promotions: paying with points

test('points pay for a promotion once the balance reaches the threshold: spend + go-live happen together', async () => {
  const a = await approved();
  give('u1', 99);
  await assert.rejects(promos.payWithPoints(a.id, 'u1'), failsWith(409, 'BELOW_THRESHOLD'));
  assert.equal(appRow(a.id).status, 'approved');

  give('u1', 1); // now 100 = threshold = price
  const live = await promos.payWithPoints(a.id, 'u1');
  assert.deepEqual([live.status, live.paidWith], ['active', 'points']);
  assert.equal(Math.round((live.endsAt - live.startsAt) / DAY), 7);
  assert.equal((await balance('u1')).available, 0);
  const spend = fx.db.pointEntry.find((e) => e.kind === 'spend');
  assert.deepEqual([spend.points, spend.applicationId], [-100, a.id]);
  assert.ok(eventTypes(a.id).includes('paid') && eventTypes(a.id).includes('activated'));
  assert.ok(notes('u1').some((t) => /paid for and goes live/.test(t)));
  await assert.rejects(promos.payWithPoints(a.id, 'u1'), failsWith(409), 'cannot pay twice');
});

test('if the points cannot cover it, nothing changes: the application stays payable (rolled back as a whole)', async () => {
  setSettings({ rewards: { redeemThreshold: 0 } });
  const a = await approved();
  give('u1', 40);
  await assert.rejects(promos.payWithPoints(a.id, 'u1'), failsWith(409, 'NOT_ENOUGH_POINTS'));
  assert.equal(appRow(a.id).status, 'approved');
  assert.equal(appRow(a.id).paidAt, null);
  assert.equal(fx.db.pointEntry.filter((e) => e.kind === 'spend').length, 0);
  assert.ok(!eventTypes(a.id).includes('activated'));
});

test('someone else cannot pay for your application; points can be switched off; a points price of 0 means money only', async () => {
  const a = await approved();
  give('u2', 500);
  await assert.rejects(promos.payWithPoints(a.id, 'u2'), failsWith(404));
  give('u1', 500);
  setSettings({ promotions: { allowPoints: false } });
  await assert.rejects(promos.payWithPoints(a.id, 'u1'), failsWith(403, 'POINTS_OFF'));
  setSettings(null);
  fx.db.promotionApplication.find((x) => x.id === a.id).pointsCost = 0;
  await assert.rejects(promos.payWithPoints(a.id, 'u1'), failsWith(409, 'NO_POINTS_PRICE'));
});

test('paying twice at the same moment spends points once', async () => {
  const a = await approved();
  give('u1', 100);
  const r = await Promise.allSettled([promos.payWithPoints(a.id, 'u1'), promos.payWithPoints(a.id, 'u1')]);
  assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
  assert.equal(fx.db.pointEntry.filter((e) => e.kind === 'spend').length, 1);
});

test('points cannot be used after the payment window closed', async () => {
  const a = await approved();
  give('u1', 100);
  appRow(a.id).payBy = new Date(Date.now() - 1000);
  await assert.rejects(promos.payWithPoints(a.id, 'u1'), failsWith(409, 'PAY_WINDOW_CLOSED'));
});

// =========================================================== promotions: the run, follow-up and admin control

test('a product already being promoted cannot be applied for again; a second booking waits for the first to end', async () => {
  const first = await approved();
  const second = await approved({ session: 'u2' }); // both approved before either paid
  give('u1', 100); give('u2', 100);
  const live1 = await promos.payWithPoints(first.id, 'u1');
  await assert.rejects(apply({ session: 'u2', title: 'Another try' }), failsWith(409, 'ALREADY_PROMOTED'));
  const live2 = await promos.payWithPoints(second.id, 'u2');
  assert.equal(live2.startsAt.getTime(), live1.endsAt.getTime(), 'starts when the first run ends');
  assert.equal(Math.round((live2.endsAt - live2.startsAt) / DAY), 7);
  const shown = await promos.activePromotions();
  assert.deepEqual(shown.map((p) => p.id), [first.id], 'only the run that has started is shown');
});

test('approving is refused while someone else’s promotion for that product is running', async () => {
  const mine = await approved({ session: 'u1' }, { feeUgx: 0 }); // live
  assert.equal(mine.status, 'active');
  // u2 applied earlier, before it went live
  fx.db.promotionApplication.push({ id: 'late', ref: 'PR-LATE22', sessionId: 'u2', siteId: 's1', productUrl: URL1, urlKey: mine.urlKey, title: 'Late', packageId: 'p1', status: 'pending_review', createdAt: new Date() });
  await assert.rejects(promos.approve('late', 'admin', {}), failsWith(409));
});

test('unpaid approvals lapse after the window (unless a payment is in flight); one reminder goes out in the last 24 hours', async () => {
  const a = await approved();
  const b = await approved({ url: URL2 });
  appRow(a.id).payBy = new Date(Date.now() + 10 * 3600_000);
  assert.equal(await promos.sendPaymentReminders(), 1);
  assert.equal(await promos.sendPaymentReminders(), 0, 'only once');
  assert.ok(notes('u1').some((t) => /Reminder: pay UGX 20,000/.test(t)));

  appRow(a.id).payBy = new Date(Date.now() - 1000);
  appRow(b.id).payBy = new Date(Date.now() - 1000);
  fx.db.momoPayment.push({ id: 'pay-b', ref: 'PV-B', applicationId: b.id, sessionId: 'u1', status: 'pending' });
  assert.equal(await promos.lapseUnpaid(), 1);
  assert.equal(appRow(a.id).status, 'lapsed');
  assert.equal(appRow(b.id).status, 'approved', 'a payment is still in flight');
  assert.ok(eventTypes(a.id).includes('lapsed'));
});

test('finished promotions are completed and the owner is told how many clicks they got', async () => {
  const live = await approved({}, { feeUgx: 0 });
  appRow(live.id).clicks = 12;
  appRow(live.id).endsAt = new Date(Date.now() - 1000);
  assert.equal(await promos.completeExpired(), 1);
  assert.equal(appRow(live.id).status, 'completed');
  assert.ok(notes('u1').some((t) => /finished.*12 clicks/.test(t)));
  assert.equal(await promos.completeExpired(), 0);
});

test('pausing stops the clock: resuming adds the paused time back; extending adds whole days', async () => {
  const live = await approved({}, { feeUgx: 0 });
  const endsBefore = appRow(live.id).endsAt.getTime();
  await assert.rejects(promos.suspend(live.id, 'admin', ''), failsWith(400));
  await promos.suspend(live.id, 'admin', 'Photo does not match the product');
  assert.equal(appRow(live.id).status, 'suspended');
  assert.equal((await promos.activePromotions()).length, 0, 'not shown while paused');
  fx.db.promotionEvent.find((e) => e.type === 'suspended').createdAt = new Date(Date.now() - 3600_000);
  await promos.resume(live.id, 'admin');
  assert.equal(appRow(live.id).status, 'active');
  assert.ok(Math.abs(appRow(live.id).endsAt.getTime() - (endsBefore + 3600_000)) < 5000);
  await assert.rejects(promos.resume(live.id, 'admin'), failsWith(409));

  const before = appRow(live.id).endsAt.getTime();
  await promos.extend(live.id, 'admin', 3, 'Make-good for the pause');
  assert.equal(appRow(live.id).endsAt.getTime(), before + 3 * DAY);
  await assert.rejects(promos.extend(live.id, 'admin', 0), failsWith(400));
});

test('cancelling a promotion paid with points can give the points back, once', async () => {
  const a = await approved();
  give('u1', 100);
  await promos.payWithPoints(a.id, 'u1');
  await assert.rejects(promos.adminCancel(a.id, 'admin', { refund: true, note: '' }), failsWith(400));
  const c = await promos.adminCancel(a.id, 'admin', { refund: true, note: 'Product sold out' });
  assert.equal(c.status, 'cancelled');
  assert.equal((await balance('u1')).available, 100);
  assert.ok(eventTypes(a.id).includes('cancelled'));
  await assert.rejects(promos.adminCancel(a.id, 'admin', { refund: true, note: 'again' }), failsWith(409));
  assert.equal(fx.db.pointEntry.filter((e) => e.kind === 'refund').length, 1);
});

test('notes: internal ones stay with the team, visible ones reach the applicant', async () => {
  const a = await apply();
  await promos.addNote(a.id, 'admin', 'Call the seller first', false);
  await promos.addNote(a.id, 'admin', 'Please add a second photo', true);
  const evs = fx.db.promotionEvent.filter((e) => e.type === 'note');
  assert.deepEqual(evs.map((e) => e.internal), [true, false]);
  assert.deepEqual(notes('u1').filter((t) => /Update on/.test(t)), ['Update on "Red sofa": Please add a second photo']);
  assert.equal(promos.serializeEvent(evs[0]).actor, 'Piitrade team', 'applicants never see which admin');
  assert.equal(promos.serializeEvent(evs[0], true).actor, 'admin');
});

// =========================================================== mobile money

const pay = (a, o = {}) => pays.startMomoPayment({ sessionId: o.session ?? 'u1', applicationId: a.id, network: o.network ?? 'mtn', phone: o.phone ?? '0772 123 456' });
const payRow = (id) => fx.db.momoPayment.find((p) => p.id === id);
const payEvents = (id) => fx.db.momoPaymentEvent.filter((e) => e.paymentId === id).map((e) => e.type);

test('starting a payment sends the provider the exact fee and our reference, and records a trail', async () => {
  const a = await approved();
  const { payment, reused } = await pay(a);
  assert.equal(reused, false);
  assert.equal(payment.status, 'pending');
  assert.equal(requests.length, 1);
  assert.deepEqual([requests[0].id, requests[0].msisdn, requests[0].amountUgx], [payment.id, '256772123456', 20000]);
  assert.match(requests[0].ref, /^PV-[A-Z2-9]{8}$/);
  assert.deepEqual(payEvents(payment.id), ['created', 'request_sent']);
  assert.ok(eventTypes(a.id).includes('payment_started'));
  assert.ok(!JSON.stringify(fx.db.promotionEvent).includes('256772123456'), 'the full number is not written to the applicant-visible trail');
});

test('asking again while a request is still open reuses it instead of sending a second prompt', async () => {
  const a = await approved();
  const first = await pay(a);
  const second = await pay(a);
  assert.equal(second.reused, true);
  assert.equal(second.payment.id, first.payment.id);
  assert.equal(requests.length, 1);
});

test('a payment can only be started for your own approved application, with a valid number and a working network', async () => {
  const a = await approved();
  await assert.rejects(pay(a, { session: 'u2' }), failsWith(404));
  await assert.rejects(pay(a, { phone: '12345' }), failsWith(400, 'INVALID_PHONE'));
  await assert.rejects(pay(a, { network: 'vodafone' }), failsWith(400));
  setSettings({ promotions: { mtn: false } });
  await assert.rejects(pay(a), failsWith(409, 'NETWORK_OFF'));
  setSettings(null);
  const pending = await apply({ url: URL2 });
  await assert.rejects(pay(pending), failsWith(409), 'not approved yet');
  appRow(a.id).payBy = new Date(Date.now() - 1000);
  await assert.rejects(pay(a), failsWith(409, 'PAY_WINDOW_CLOSED'));
  assert.equal(requests.length, 0);
});

test('when the provider confirms, the fee is recorded and the promotion goes live — once, however often we ask', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  await pays.syncPayment(payment.id);
  assert.equal(payRow(payment.id).status, 'pending');
  assert.ok(payRow(payment.id).lastCheckedAt);

  statusFor = async () => ({ status: 'successful', providerRef: 'FT-778' });
  await pays.syncPayment(payment.id);
  await pays.syncPayment(payment.id);
  const p = payRow(payment.id);
  assert.deepEqual([p.status, p.providerRef, p.manual], ['successful', 'FT-778', false]);
  assert.deepEqual([appRow(a.id).status, appRow(a.id).paidWith], ['active', 'momo']);
  assert.equal(eventTypes(a.id).filter((t) => t === 'activated').length, 1);
  assert.ok(notes('u1').some((t) => /Payment of UGX 20,000 received/.test(t)));
  assert.ok(payEvents(payment.id).includes('successful'));
});

test('a declined or failed payment explains why in plain words, leaves the application payable, and can be retried', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  statusFor = async () => ({ status: 'failed', code: 'NOT_ENOUGH_FUNDS' });
  await pays.syncPayment(payment.id);
  assert.equal(payRow(payment.id).status, 'failed');
  assert.match(payRow(payment.id).failureReason, /not enough money/i);
  assert.equal(appRow(a.id).status, 'approved');
  assert.ok(eventTypes(a.id).includes('payment_failed'));
  assert.ok(notes('u1').some((t) => /did not go through.*not enough money/i.test(t)));
  const retry = await pay(a);
  assert.notEqual(retry.payment.id, payment.id);
});

test('too many attempts on one application are stopped', async () => {
  const a = await approved();
  for (let i = 0; i < 5; i++) {
    const { payment } = await pay(a);
    statusFor = async () => ({ status: 'failed', code: 'APPROVAL_REJECTED' });
    await pays.syncPayment(payment.id);
  }
  await assert.rejects(pay(a), failsWith(429, 'TOO_MANY_ATTEMPTS'));
});

test('a number the provider refuses fails at once with a clear message', async () => {
  const a = await approved();
  requestBehaviour = async () => { throw new ProviderError('rejected', 'PAYER_NOT_FOUND', 'unknown'); };
  await assert.rejects(pay(a), failsWith(422, 'PROVIDER_REJECTED'));
  const p = fx.db.momoPayment[0];
  assert.deepEqual([p.status, p.failureCode], ['failed', 'PAYER_NOT_FOUND']);
  assert.equal(appRow(a.id).status, 'approved');
});

test('if we cannot tell whether the provider got the request, the payment stays open so the poller can find out', async () => {
  const a = await approved();
  requestBehaviour = async () => { throw new ProviderError('unavailable', 'NETWORK', 'timeout'); };
  const r = await pay(a);
  assert.equal(r.unconfirmed, true);
  assert.equal(r.payment.status, 'pending');
  assert.ok(payEvents(r.payment.id).includes('request_unconfirmed'));
  statusFor = async () => ({ status: 'successful', providerRef: 'LATE-1' });
  assert.equal(await pays.pollOpenPayments(), 1);
  assert.equal(appRow(a.id).status, 'active');
});

test('the networks and credentials must be available', async () => {
  const a = await approved();
  momo._setProvider({ name: 'airtel', isConfigured: () => false, requestPayment: async () => ({}), getStatus: async () => ({ status: 'pending' }) });
  await assert.rejects(pay(a, { network: 'airtel' }), failsWith(503, 'PROVIDER_NOT_CONFIGURED'));
});

test('a request nobody answers expires — but a late approval on the phone is still honoured', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  payRow(payment.id).expiresAt = new Date(Date.now() - 1000);
  await pays.syncPayment(payment.id);
  assert.equal(payRow(payment.id).status, 'expired');
  assert.ok(eventTypes(a.id).includes('payment_expired'));
  assert.equal(appRow(a.id).status, 'approved');

  statusFor = async () => ({ status: 'successful', providerRef: 'LATE-2' });
  await pays.syncPayment(payment.id);
  assert.equal(payRow(payment.id).status, 'successful');
  assert.equal(appRow(a.id).status, 'active');
  assert.equal(payRow(payment.id).followUp, '', 'no follow-up needed: the application was still waiting');
});

test('money that arrives for an application that no longer needs it is flagged for an admin, and can be resolved', async () => {
  const a = await approved();
  give('u1', 100);
  await promos.payWithPoints(a.id, 'u1'); // already live
  fx.db.momoPayment.push({ id: 'dup', ref: 'PV-DUP', applicationId: a.id, sessionId: 'u1', provider: 'mtn', msisdn: '256772123456', amountUgx: 20000, status: 'pending', expiresAt: new Date(Date.now() + 60_000), createdAt: new Date() });
  statusFor = async () => ({ status: 'successful', providerRef: 'X1' });
  await pays.syncPayment('dup');
  assert.equal(payRow('dup').status, 'successful');
  assert.match(payRow('dup').followUp, /Duplicate payment.*UGX 20,000/);
  assert.equal(appRow(a.id).paidWith, 'points', 'the application is untouched');
  assert.ok(notes('u1').some((t) => /could not apply it/.test(t)));
  await pays.resolveFollowUp('dup', 'finance@piitrade', 'Refunded by hand');
  assert.ok(payRow('dup').followUpResolvedAt);
  await assert.rejects(pays.resolveFollowUp('dup', 'finance', ''), failsWith(409));
});

test('a callback only makes us re-check; an unknown payment is ignored', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  assert.equal(await pays.handleCallback('does-not-exist'), false);
  statusFor = async () => ({ status: 'successful', providerRef: 'CB-1' });
  assert.equal(await pays.handleCallback(payment.id), true);
  assert.equal(payRow(payment.id).status, 'successful');
  assert.ok(payEvents(payment.id).includes('callback_received'));
});

test('a callback cannot mark a payment paid if the provider says it is not', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  statusFor = async () => ({ status: 'pending' });
  await pays.handleCallback(payment.id);
  assert.equal(payRow(payment.id).status, 'pending');
  assert.equal(appRow(a.id).status, 'approved');
});

test('two confirmations at once settle the payment once', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  const r = await Promise.all([pays.settleSuccess(payment.id, { providerRef: 'A' }), pays.settleSuccess(payment.id, { providerRef: 'A' })]);
  assert.deepEqual(r.map((x) => x.changed).sort(), [false, true]);
  assert.equal(eventTypes(a.id).filter((t) => t === 'activated').length, 1);
});

test('an admin can record money that arrived but never confirmed — with a reason, once', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  statusFor = async () => ({ status: 'failed', code: 'EXPIRED' });
  await pays.syncPayment(payment.id);
  assert.equal(payRow(payment.id).status, 'failed');
  await assert.rejects(pays.markReceived(payment.id, 'finance@piitrade', { note: '' }), failsWith(400));
  await pays.markReceived(payment.id, 'finance@piitrade', { providerRef: 'STMT-42', note: 'Seen on the MTN statement' });
  const p = payRow(payment.id);
  assert.deepEqual([p.status, p.manual, p.providerRef], ['successful', true, 'STMT-42']);
  assert.deepEqual([appRow(a.id).status, appRow(a.id).paidWith], ['active', 'manual']);
  assert.ok(fx.db.momoPaymentEvent.some((e) => e.type === 'marked_received' && e.actor === 'finance@piitrade'));
  await assert.rejects(pays.markReceived(payment.id, 'finance@piitrade', { note: 'again please' }), failsWith(409));
});

test('an admin can stop waiting on a payment, but not cancel one that already succeeded', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  await pays.cancelPayment(payment.id, 'admin', 'Customer called to say they changed their mind');
  assert.equal(payRow(payment.id).status, 'cancelled');
  await assert.rejects(pays.cancelPayment(payment.id, 'admin', ''), failsWith(409));
});

test('the background poll asks the provider about open payments and skips ones checked a moment ago', async () => {
  const a = await approved();
  const b = await approved({ url: URL2 });
  const p1 = (await pay(a)).payment;
  const p2 = (await pay(b)).payment;
  statusFor = async () => ({ status: 'successful', providerRef: 'P' });
  payRow(p2.id).lastCheckedAt = new Date(); // just checked
  assert.equal(await pays.pollOpenPayments(), 1);
  assert.equal(payRow(p1.id).status, 'successful');
  assert.equal(payRow(p2.id).status, 'pending');
});

test('a payment row whose request never left our server is failed after two minutes, not left hanging', async () => {
  const a = await approved();
  fx.db.momoPayment.push({ id: 'ghost', ref: 'PV-GHOST', applicationId: a.id, sessionId: 'u1', provider: 'mtn', msisdn: '256772123456', amountUgx: 20000, status: 'initiated', expiresAt: new Date(Date.now() + 60_000), createdAt: new Date(Date.now() - 3 * 60_000) });
  await pays.syncPayment('ghost');
  assert.equal(payRow('ghost').status, 'failed');
  assert.equal(payRow('ghost').failureCode, 'REQUEST_NOT_SENT');
});

test('what the applicant sees never includes the full phone number; admins with payment rights do', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  assert.equal(pays.serializePayment(payRow(payment.id)).phone, '+256 7** *** 456');
  assert.equal(pays.serializePayment(payRow(payment.id), { admin: true }).phone, '256772123456');
});

test('cancelling a promotion paid by mobile money flags the refund for finance (we have no payout channel)', async () => {
  const a = await approved();
  const { payment } = await pay(a);
  statusFor = async () => ({ status: 'successful', providerRef: 'R1' });
  await pays.syncPayment(payment.id);
  await promos.adminCancel(a.id, 'admin', { refund: true, note: 'Seller withdrew the product' });
  assert.match(payRow(payment.id).followUp, /Refund due: send UGX 20,000/);
});

// =========================================================== promoted search results

test('promoted products come first in search results and are flagged; everything else keeps its order', async () => {
  const { markPromoted } = require('../dist/lib/rewards/promoted');
  const live = await approved({ url: 'https://shop.com/p/2?utm_source=x' }, { feeUgx: 0 });
  assert.equal(live.status, 'active');
  const results = [{ listingUrl: 'https://shop.com/p/1' }, { listingUrl: 'https://shop.com/p/2' }, { listingUrl: 'https://shop.com/p/3' }];
  const out = await markPromoted(results);
  assert.deepEqual(out.map((r) => r.listingUrl), ['https://shop.com/p/2', 'https://shop.com/p/1', 'https://shop.com/p/3']);
  assert.deepEqual(out.map((r) => !!r.promoted), [true, false, false]);
  appRow(live.id).status = 'suspended';
  assert.deepEqual((await markPromoted(results)).map((r) => r.listingUrl), results.map((r) => r.listingUrl), 'a paused promotion is not boosted');
});
