const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../dist/lib/feed/personalization');
const I = require('../dist/lib/feed/interests');

const NOW = new Date('2026-12-18T00:00:00Z');
const vid = (id, baseScore, hashtags = [], uploaderSessionId = null, ageH = 1) => ({ id, baseScore, hashtags, uploaderSessionId, createdAt: new Date(NOW.getTime() - ageH * 3_600_000) });
const profile = (over = {}) => ({ tags: new Map(), creators: new Map(), following: new Set(), seen: new Set(), ...over });

test('weights fade with a 30-day half-life and never grow', () => {
  assert.equal(P.decayedWeight(8, NOW, NOW), 8);
  assert.ok(Math.abs(P.decayedWeight(8, new Date(NOW.getTime() - 30 * 86_400_000), NOW) - 4) < 1e-9);
  assert.equal(P.decayedWeight(8, new Date(NOW.getTime() + 86_400_000), NOW), 8); // a future date is not a boost
  assert.equal(P.decayedWeight(NaN, NOW, NOW), 0);
  assert.equal(P.decayedWeight(5, 'garbage', NOW), 5);
});

test('signals add, then clamp to the allowed range', () => {
  assert.equal(P.applySignal(0, 'like'), 3);
  assert.equal(P.applySignal(19, 'like'), P.WEIGHT_MAX);
  assert.equal(P.applySignal(-4, 'skipped'), -5);
  assert.equal(P.applySignal(-5, 'skipped'), P.WEIGHT_MIN);
  assert.equal(P.applySignal(NaN, 'like'), 3);
});

test('watch reports: finished, half-watched, skipped, and everything else teaches nothing', () => {
  assert.equal(P.watchSignal(9500, 10, 0, false), 'completed');
  assert.equal(P.watchSignal(9500, 10, 9000, true), null, 'a finished video only counts once');
  assert.equal(P.watchSignal(6000, 10, 0, false), 'halfWatched');
  assert.equal(P.watchSignal(7000, 10, 6000, false), null, 'half-watched only counts once');
  assert.equal(P.watchSignal(800, 30, 0, false), 'skipped');
  assert.equal(P.watchSignal(800, 30, 500, false), null, 'only the first report can be a skip');
  assert.equal(P.watchSignal(800, 3, 0, false), null, 'a very short video is not skipped by a quick look');
  assert.equal(P.watchSignal(4000, 30, 0, false), null);
  assert.equal(P.watchSignal(5000, null, 0, false), null, 'unknown duration: nothing to compare against');
  assert.equal(P.watchSignal(NaN, 10, 0, false), null);
});

test('no taste data gives a neutral multiplier; liked tags raise it and disliked ones lower it, within bounds', () => {
  const c = vid('a', 1, ['land']);
  assert.equal(P.interestMultiplier(c, profile()), 1);
  assert.ok(P.interestMultiplier(c, profile({ tags: new Map([['land', 6]]) })) > 1.5);
  assert.ok(P.interestMultiplier(c, profile({ tags: new Map([['land', -5]]) })) < 0.5);
  assert.equal(P.interestMultiplier(c, profile({ tags: new Map([['land', 20]]) })), P.MULTIPLIER_MAX);
  assert.equal(P.interestMultiplier(vid('z', 1, ['land'], 'u'), profile({ tags: new Map([['land', -5]]), creators: new Map([['u', -50]]) })), P.MULTIPLIER_MIN);
  // Many tags are not favoured just for being many: one liked tag among five is worth less than one of one.
  const many = vid('m', 1, ['land', 'a', 'b', 'c', 'd']);
  const taste = profile({ tags: new Map([['land', 6]]) });
  assert.ok(P.interestMultiplier(many, taste) < P.interestMultiplier(c, taste));
});

test('a viewer with no history gets the shared trending order', () => {
  const list = [vid('a', 5), vid('b', 9), vid('c', 7), vid('d', 1)];
  assert.deepEqual(P.rankForYou(list, profile(), 4), ['b', 'c', 'a', 'd']);
});

test('taste moves matching videos up; following a creator does too', () => {
  const list = [vid('a', 9, ['news']), vid('b', 8, ['land']), vid('c', 7, [], 'friend')];
  assert.deepEqual(P.rankForYou(list, profile({ tags: new Map([['land', 8]]) }), 3).slice(0, 1), ['b']);
  assert.deepEqual(P.rankForYou(list, profile({ following: new Set(['friend']) }), 3).slice(0, 1), ['c']);
});

test('videos already watched sink to the end but are still available', () => {
  const list = [vid('a', 9), vid('b', 8), vid('c', 7)];
  assert.deepEqual(P.rankForYou(list, profile({ seen: new Set(['a']) }), 3), ['b', 'c', 'a']);
  assert.deepEqual(P.rankForYou(list, profile({ seen: new Set(['a', 'b', 'c']) }), 3).length, 3);
});

test('no creator fills the list while others are available; the cap lifts when nothing else is left', () => {
  const same = ['a', 'b', 'c', 'd', 'e'].map((id, i) => vid(id, 100 - i, [], 'u1'));
  const other = [vid('x', 1, [], 'u2'), vid('y', 1, [], 'u3')];
  const out = P.rankForYou([...same, ...other], profile(), 5);
  assert.equal(out.filter((id) => same.some((s) => s.id === id)).length, 3);
  assert.equal(P.rankForYou(same, profile(), 5).length, 5, 'with only one creator, all of them are shown');
});

test('every fifth slot is exploration: the best unseen video by shared ranking, whatever the taste', () => {
  const liked = ['l1', 'l2', 'l3', 'l4', 'l5'].map((id, i) => vid(id, 1, ['land'], 'c' + i));
  const hit = vid('hit', 2, ['news'], 'ch'); // ranks below the liked videos by taste, above them by shared ranking
  const out = P.rankForYou([...liked, hit], profile({ tags: new Map([['land', 10]]) }), 6);
  assert.equal(out[4], 'hit');
  assert.equal(out.length, 6);
});

test('output is deterministic, duplicate-free, ignores bad limits and does not modify the input', () => {
  const list = [vid('a', 3, ['x'], 'u'), vid('b', 3, ['x'], 'u'), vid('a', 3, ['x'], 'u'), vid('c', NaN), vid('d', -4)];
  const copy = JSON.stringify(list);
  const first = P.rankForYou(list, profile(), 10);
  assert.deepEqual(first, P.rankForYou(list, profile(), 10));
  assert.equal(new Set(first).size, first.length);
  assert.equal(JSON.stringify(list), copy);
  for (const bad of [0, -1, NaN, Infinity, undefined]) assert.deepEqual(P.rankForYou(list, profile(), bad), []);
  assert.deepEqual(P.rankForYou([], profile(), 5), []);
});

// ---------------------------------------------------------------- the database side, against an in-memory fake
function fakeDb() {
  const rows = [];
  const find = (w) => rows.filter((r) => r.sessionId === w.sessionId && (!w.OR || w.OR.some((o) => o.kind === r.kind && o.key === r.key)));
  return {
    rows,
    sessionInterest: {
      findMany: async ({ where }) => (where.id ? rows.filter((r) => where.id.in.includes(r.id)) : find(where)).map((r) => ({ ...r })),
      upsert: async ({ where, create, update }) => {
        const k = where.sessionId_kind_key;
        const row = rows.find((r) => r.sessionId === k.sessionId && r.kind === k.kind && r.key === k.key);
        if (row) Object.assign(row, update, { updatedAt: new Date() });
        else rows.push({ id: String(rows.length + 1) + Math.random(), updatedAt: new Date(), ...create });
      },
      deleteMany: async ({ where }) => {
        const before = rows.length;
        for (let i = rows.length - 1; i >= 0; i--) if (where.id ? where.id.in.includes(rows[i].id) : rows[i].sessionId === where.sessionId) rows.splice(i, 1);
        return { count: before - rows.length };
      },
    },
    follow: { findMany: async () => [{ followingSessionId: 'friend' }] },
    userVideoState: { findMany: async () => [{ videoId: 'v1' }] },
  };
}

test('learn: a like teaches every tag and the uploader, once per call', async () => {
  const db = fakeDb();
  await I.learn(db, 's1', { hashtags: ['land', 'plots'], uploaderSessionId: 'u1' }, 'like', NOW);
  assert.deepEqual(db.rows.map((r) => [r.kind, r.key, r.weight]).sort(), [['creator', 'u1', 3], ['tag', 'land', 3], ['tag', 'plots', 3]]);
  await I.learn(db, 's1', { hashtags: ['land'], uploaderSessionId: 'u1' }, 'like', new Date());
  // the second call's clock is a few milliseconds later than the stored time, so the old weight has faded by a hair
  assert.ok(Math.abs(db.rows.find((r) => r.key === 'land').weight - 6) < 1e-3);
});

test('learn: anonymous sessions and your own uploads teach nothing', async () => {
  const db = fakeDb();
  await I.learn(db, 'anonymous', { hashtags: ['x'], uploaderSessionId: 'u' }, 'like');
  await I.learn(db, '', { hashtags: ['x'] }, 'like');
  assert.equal(db.rows.length, 0);
  await I.learn(db, 's1', { hashtags: [], uploaderSessionId: 's1' }, 'like');
  assert.equal(db.rows.length, 0);
});

test('learn never throws, even when the database does', async () => {
  const db = fakeDb();
  db.sessionInterest.findMany = async () => {
    throw new Error('db down');
  };
  await assert.doesNotReject(I.learn(db, 's1', { hashtags: ['x'] }, 'like'));
});

test('learn keeps only the strongest rows per session', async () => {
  const db = fakeDb();
  for (let i = 0; i < I.MAX_INTERESTS_PER_SESSION + 5; i++) db.rows.push({ id: 'r' + i, sessionId: 's1', kind: 'tag', key: 't' + i, weight: i === 0 ? 0.01 : 1 + i / 100, updatedAt: new Date() });
  await I.learn(db, 's1', { hashtags: ['fresh'] }, 'like');
  assert.equal(db.rows.length, I.MAX_INTERESTS_PER_SESSION);
  assert.ok(db.rows.some((r) => r.key === 'fresh'));
  assert.ok(!db.rows.some((r) => r.key === 't0'), 'the weakest row went');
});

test('loadProfile reads taste (faded), follows and seen; falls back to empty on failure', async () => {
  const db = fakeDb();
  db.rows.push({ id: '1', sessionId: 's1', kind: 'tag', key: 'land', weight: 8, updatedAt: new Date(NOW.getTime() - 30 * 86_400_000) });
  db.rows.push({ id: '2', sessionId: 's1', kind: 'creator', key: 'u1', weight: 2, updatedAt: NOW });
  const p = await I.loadProfile(db, 's1', NOW);
  assert.ok(Math.abs(p.tags.get('land') - 4) < 1e-9);
  assert.equal(p.creators.get('u1'), 2);
  assert.ok(p.following.has('friend') && p.seen.has('v1'));
  assert.equal((await I.loadProfile(db, 'anonymous')).tags.size, 0);
  db.follow.findMany = async () => {
    throw new Error('x');
  };
  assert.equal((await I.loadProfile(db, 's1')).tags.size, 0);
});

test('resetInterests clears only that session', async () => {
  const db = fakeDb();
  db.rows.push({ id: '1', sessionId: 's1', kind: 'tag', key: 'a', weight: 1, updatedAt: NOW }, { id: '2', sessionId: 's2', kind: 'tag', key: 'a', weight: 1, updatedAt: NOW });
  assert.equal(await I.resetInterests(db, 's1'), 1);
  assert.deepEqual(db.rows.map((r) => r.sessionId), ['s2']);
  assert.equal(await I.resetInterests(db, 'anonymous'), 0);
});

test('recordWatch keeps the longest watch, teaches once per milestone, and ignores bad input', async () => {
  const db = fakeDb();
  const states = [];
  db.userVideoState.findUnique = async ({ where }) => states.find((s) => s.sessionId === where.sessionId_videoId.sessionId && s.videoId === where.sessionId_videoId.videoId) || null;
  db.userVideoState.create = async ({ data }) => states.push({ id: 'st' + states.length, ...data });
  db.userVideoState.update = async ({ where, data }) => Object.assign(states.find((s) => s.id === where.id), data);
  const video = { id: 'v9', duration: 10, hashtags: ['land'], uploaderSessionId: 'u1' };

  await I.recordWatch(db, 's1', video, 6000, NOW); // half-watched: +1
  assert.equal(db.rows.find((r) => r.key === 'land').weight, 1);
  await I.recordWatch(db, 's1', video, 3000, NOW); // shorter than before: nothing changes
  assert.equal(states[0].watchMs, 6000);
  await I.recordWatch(db, 's1', video, 9600, NOW); // finished: +2
  assert.equal(db.rows.find((r) => r.key === 'land').weight, 3);
  assert.equal(states[0].completed, true);
  await I.recordWatch(db, 's1', video, 9900, NOW); // finishing again teaches nothing more
  assert.equal(db.rows.find((r) => r.key === 'land').weight, 3);

  await I.recordWatch(db, 's1', { id: 'v10', duration: 30, hashtags: ['news'] }, 900, NOW); // quick swipe-away: -1
  assert.equal(db.rows.find((r) => r.key === 'news').weight, -1);

  const before = JSON.stringify(states);
  for (const bad of [NaN, -5, 'x', undefined]) await I.recordWatch(db, 's1', video, bad, NOW);
  await I.recordWatch(db, 'anonymous', video, 9000, NOW);
  assert.equal(JSON.stringify(states), before);

  await I.recordWatch(db, 's2', video, 10 ** 9, NOW); // an absurd report is capped to the video's length
  assert.equal(states.find((s) => s.sessionId === 's2').watchMs, 10500);
  db.userVideoState.findUnique = async () => {
    throw new Error('db down');
  };
  await assert.doesNotReject(I.recordWatch(db, 's1', video, 5000, NOW));
});

test('a dismissed video is never ranked, however good its score, and the rest keep their order', () => {
  const list = [vid('a', 9), vid('b', 8), vid('c', 7)];
  assert.deepEqual(P.rankForYou(list, profile({ dismissed: new Set(['a']) }), 3), ['b', 'c']);
  assert.deepEqual(P.rankForYou(list, profile({ dismissed: new Set(['a', 'b', 'c']) }), 3), []);
});

test('dismissVideo remembers the video and teaches strongly against its tags and creator', async () => {
  const db = fakeDb();
  const upserts = [];
  db.userVideoState.upsert = async (args) => upserts.push(args);
  const ok = await I.dismissVideo(db, 's1', { id: 'v1', hashtags: ['news'], uploaderSessionId: 'u1' });
  assert.equal(ok, true);
  assert.deepEqual(upserts[0].create, { sessionId: 's1', videoId: 'v1', dismissed: true });
  assert.equal(upserts[0].update.dismissed, true);
  assert.deepEqual(db.rows.map((r) => [r.key, r.weight]).sort(), [['news', -5], ['u1', -5]]);
  assert.equal(await I.dismissVideo(db, 'anonymous', { id: 'v1' }), false);
  assert.equal(upserts.length, 1);
  db.userVideoState.upsert = async () => {
    throw new Error('db down');
  };
  await assert.rejects(I.dismissVideo(db, 's1', { id: 'v2' }), /db down/, 'an explicit request must not fail silently');
});

test('loadProfile includes the dismissed set', async () => {
  const db = fakeDb();
  db.userVideoState.findMany = async ({ where }) => (where.dismissed ? [{ videoId: 'bad' }] : [{ videoId: 'v1' }]);
  const p = await I.loadProfile(db, 's1', NOW);
  assert.ok(p.dismissed.has('bad') && !p.dismissed.has('v1') && p.seen.has('v1'));
});
