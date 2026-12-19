const { test } = require('node:test');
const assert = require('node:assert/strict');
const S = require('../dist/lib/core/secrets');

const withEnv = (env, fn) => {
  const old = process.env.NODE_ENV;
  if (env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env;
  const warn = console.warn;
  const warnings = [];
  console.warn = (m) => warnings.push(m);
  try { return fn(warnings); } finally { console.warn = warn; if (old === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = old; }
};

test('what counts as a strong secret', () => {
  assert.equal(S.isStrongSecret('a-long-random-value-1234'), true);
  for (const bad of [undefined, null, '', '   ', 'short', 'change-me', 'CHANGE-ME', 'dev-only-insecure-secret-change-me', 'x'.repeat(15)]) assert.equal(S.isStrongSecret(bad), false, String(bad));
});

test('a strong value is used as given, in every environment', () => {
  for (const env of [undefined, 'production', 'development', 'test']) withEnv(env, () => assert.equal(S.resolveSecret('A', '  a-long-random-value-1234 ', 'dev'), 'a-long-random-value-1234'));
});

test('outside development a missing or placeholder secret becomes a random per-process one, with one warning', () => {
  withEnv('production', (warnings) => {
    const a = S.resolveSecret('K1', undefined, 'dev-default');
    assert.notEqual(a, 'dev-default');
    assert.equal(a.length, 64);
    assert.equal(S.resolveSecret('K1', 'change-me', 'dev-default'), a, 'the same process keeps one value');
    assert.notEqual(S.resolveSecret('K2', undefined, 'dev-default'), a, 'each name gets its own');
    assert.equal(warnings.filter((w) => w.includes('K1')).length, 1, 'warned once per name');
  });
  withEnv(undefined, () => assert.notEqual(S.resolveSecret('K3', 'change-me', 'dev-default'), 'change-me'), 'an unset NODE_ENV is treated as production');
});

test('development and tests keep the readable defaults so local setups need no configuration', () => {
  for (const env of ['development', 'test']) withEnv(env, () => {
    assert.equal(S.resolveSecret('D', undefined, 'dev-default'), 'dev-default');
    assert.equal(S.resolveSecret('D', 'mine', 'dev-default'), 'mine');
  });
});

test('safeEqual compares correctly, whatever the lengths', () => {
  assert.equal(S.safeEqual('abc', 'abc'), true);
  assert.equal(S.safeEqual('abc', 'abd'), false);
  assert.equal(S.safeEqual('abc', 'abcd'), false);
  assert.equal(S.safeEqual('', ''), true);
});
