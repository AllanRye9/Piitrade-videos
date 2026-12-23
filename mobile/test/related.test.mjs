import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRelated, mergeVideos, MAX_SUGGESTIONS } from '../src/lib/related.ts';

const v = (id, extra = {}) => ({ id, hashtags: [], uploader: null, ...extra });
const none = async () => ({ videos: [] });

test('related: same-tag and same-creator videos come first, the current video never', async () => {
  const cur = v('cur', { hashtags: ['shoes', 'kampala', 'extra'], uploader: { handle: 'amy' } });
  const asked = [];
  const out = await loadRelated(cur, {
    getHashtagVideos: async (t) => { asked.push(t); return { videos: [v('a'), v('cur'), v('b')] }; },
    getAccount: async () => ({ videos: [v('b'), v('c')] }),
    getTrendingVideos: async () => ({ videos: [v('z')] }),
  });
  assert.deepEqual(asked, ['shoes', 'kampala']); // only the first two tags
  assert.deepEqual(out.map((x) => x.id), ['a', 'b', 'c', 'z']); // deduped, current excluded, trending tops up a short list
});

test('related: trending is skipped when there are enough, and one failing source is ignored', async () => {
  const many = Array.from({ length: 40 }, (_, i) => v(`t${i}`));
  let trendingCalls = 0;
  const out = await loadRelated(v('cur', { hashtags: ['x'], uploader: { handle: 'bo' } }), {
    getHashtagVideos: async () => ({ videos: many }),
    getAccount: async () => { throw new Error('down'); },
    getTrendingVideos: async () => { trendingCalls++; return { videos: [] }; },
  });
  assert.equal(out.length, MAX_SUGGESTIONS);
  assert.equal(trendingCalls, 0);
});

test('related: a video with nothing in common falls back to trending; empty everywhere gives an empty list', async () => {
  const out = await loadRelated(v('cur'), { getHashtagVideos: none, getAccount: none, getTrendingVideos: async () => ({ videos: [v('t1'), v('cur')] }) });
  assert.deepEqual(out.map((x) => x.id), ['t1']);
  assert.deepEqual(await loadRelated(v('cur'), { getHashtagVideos: none, getAccount: none, getTrendingVideos: async () => { throw new Error('x'); } }), []);
  assert.deepEqual(mergeVideos([v('a')], [v('a'), v('b')]).map((x) => x.id), ['a', 'b']);
});
