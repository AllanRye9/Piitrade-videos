const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeDb } = require('./support/fakeDb');

const fx = createFakeDb();
fx.install();

const points = require('../dist/lib/rewards/points');
const promos = require('../dist/lib/rewards/promotions');
const settings = require('../dist/lib/core/settings');

const DAY = 86_400_000;
const URL1 = 'https://shop.com/p/1';
const URL2 = 'https://shop.com/p/2';
const failsWith = (status, code) => (e) => e.status === status && (code === undefined || e.code === code);

function setSettings(patch) {
  fx.db.appSetting.length = 0;
  if (patch) fx.db.appSetting.push({ key: 'site', value: JSON.stringify(patch), updatedAt: new Date(), updatedBy: 't' });
  settings.clearSettingsCache();
}

beforeEach(() => {
  fx.reset();
  setSettings(null);
  const d = fx.db;
  d.site.push({ id: 's1', slug: 'shop', name: 'Shop', baseUrl: 'https://shop.com', active: true, currency: 'UGX' });
  d.promotionPackage.push({ id: 'p1', name: 'Starter', description: '', durationDays: 7, pointsCost: 100, active: true, sortOrder: 1 });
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
  assert.throws(() => settings.applySettingsPatch(base, { promotions: { enabled: 'yes' } }), /promotions\.enabled/);
  assert.deepEqual(Object.keys(base.promotions).sort(), ['enabled', 'maxOpenPerUser', 'payWindowHours'], 'points are the only way to pay: there are no payment-method switches');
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

test('approval sets the points price and a payment deadline; rejection needs a reason; each can happen once', async () => {
  const a = await apply();
  await assert.rejects(promos.reject(a.id, 'admin', ''), failsWith(400));
  const ok = await promos.approve(a.id, 'admin@piitrade', { note: 'Looks good' });
  assert.equal(ok.status, 'approved');
  assert.equal(ok.pointsCost, 100);
  assert.ok(Math.abs(ok.payBy.getTime() - (Date.now() + 72 * 3600_000)) < 60_000, 'default 72 h to pay');
  assert.ok(notes('u1').some((t) => /approved/.test(t) && /100 points/.test(t)));
  await assert.rejects(promos.approve(a.id, 'admin', {}), failsWith(409));
  await assert.rejects(promos.reject(a.id, 'admin', 'too late'), failsWith(409));

  const b = await apply({ url: URL2 });
  await promos.reject(b.id, 'admin', 'Photos are missing');
  assert.equal(appRow(b.id).status, 'rejected');
  assert.ok(notes('u1').some((t) => /not approved: Photos are missing/.test(t)));
});

test('an admin can change the points price; bad numbers are refused', async () => {
  const a = await apply();
  await assert.rejects(promos.approve(a.id, 'admin', { pointsCost: -5 }), failsWith(400));
  await assert.rejects(promos.approve(a.id, 'admin', { pointsCost: 1.5 }), failsWith(400));
  const ok = await promos.approve(a.id, 'admin', { pointsCost: 60 });
  assert.equal(ok.pointsCost, 60);
});

test('a free promotion (price 0 points) goes live straight away', async () => {
  const live = await approved({}, { pointsCost: 0 });
  assert.equal(live.status, 'active');
  assert.equal(live.paidWith, 'free');
  assert.equal(Math.round((live.endsAt - live.startsAt) / DAY), 7);
  assert.deepEqual(eventTypes(live.id), ['submitted', 'approved', 'paid', 'activated']);
});

test('the applicant can cancel before paying, once', async () => {
  const a = await approved();
  await assert.rejects(promos.cancelByApplicant(a.id, 'u2'), failsWith(404), 'not your application');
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

test('someone else cannot pay for your application; the points programme can be switched off; an approved application with no points price cannot be paid', async () => {
  const a = await approved();
  give('u2', 500);
  await assert.rejects(promos.payWithPoints(a.id, 'u2'), failsWith(404));
  give('u1', 500);
  setSettings({ rewards: { enabled: false } });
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
  const mine = await approved({ session: 'u1' }, { pointsCost: 0 }); // live
  assert.equal(mine.status, 'active');
  // u2 applied earlier, before it went live
  fx.db.promotionApplication.push({ id: 'late', ref: 'PR-LATE22', sessionId: 'u2', siteId: 's1', productUrl: URL1, urlKey: mine.urlKey, title: 'Late', packageId: 'p1', status: 'pending_review', createdAt: new Date() });
  await assert.rejects(promos.approve('late', 'admin', {}), failsWith(409));
});

test('unpaid approvals lapse after the window; one reminder goes out in the last 24 hours', async () => {
  const a = await approved();
  const b = await approved({ url: URL2 });
  appRow(a.id).payBy = new Date(Date.now() + 10 * 3600_000);
  assert.equal(await promos.sendPaymentReminders(), 1);
  assert.equal(await promos.sendPaymentReminders(), 0, 'only once');
  assert.ok(notes('u1').some((t) => /Reminder: pay 100 points/.test(t)));

  appRow(a.id).payBy = new Date(Date.now() - 1000);
  appRow(b.id).payBy = new Date(Date.now() - 1000);
  assert.equal(await promos.lapseUnpaid(), 2);
  assert.equal(appRow(a.id).status, 'lapsed');
  assert.equal(appRow(b.id).status, 'lapsed');
  assert.ok(eventTypes(a.id).includes('lapsed'));
});

test('finished promotions are completed and the owner is told how many clicks they got', async () => {
  const live = await approved({}, { pointsCost: 0 });
  appRow(live.id).clicks = 12;
  appRow(live.id).endsAt = new Date(Date.now() - 1000);
  assert.equal(await promos.completeExpired(), 1);
  assert.equal(appRow(live.id).status, 'completed');
  assert.ok(notes('u1').some((t) => /finished.*12 clicks/.test(t)));
  assert.equal(await promos.completeExpired(), 0);
});

test('pausing stops the clock: resuming adds the paused time back; extending adds whole days', async () => {
  const live = await approved({}, { pointsCost: 0 });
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

// =========================================================== search

test('promoted products come first in search results and are flagged; everything else keeps its order', async () => {
  const { markPromoted } = require('../dist/lib/rewards/promoted');
  const live = await approved({ url: 'https://shop.com/p/2?utm_source=x' }, { pointsCost: 0 });
  assert.equal(live.status, 'active');
  const results = [{ listingUrl: 'https://shop.com/p/1' }, { listingUrl: 'https://shop.com/p/2' }, { listingUrl: 'https://shop.com/p/3' }];
  const out = await markPromoted(results);
  assert.deepEqual(out.map((r) => r.listingUrl), ['https://shop.com/p/2', 'https://shop.com/p/1', 'https://shop.com/p/3']);
  assert.deepEqual(out.map((r) => !!r.promoted), [true, false, false]);
  appRow(live.id).status = 'suspended';
  assert.deepEqual((await markPromoted(results)).map((r) => r.listingUrl), results.map((r) => r.listingUrl), 'a paused promotion is not boosted');
});
