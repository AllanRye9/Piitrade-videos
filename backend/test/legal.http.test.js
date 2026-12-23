const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createFakeDb } = require('./support/fakeDb');

const fx = createFakeDb();
fx.install();
const resolve = (p) => require.resolve(p);
const stub = (p, exports) => { require.cache[resolve(p)] = { id: resolve(p), filename: resolve(p), loaded: true, exports }; };
const pass = (_q, _s, n) => n();
stub('../dist/middleware/rateLimit', new Proxy({}, { get: () => pass }));
const asAdmin = (req) => { req.admin = { id: 'a1', email: 'admin@piitrade', role: 'SECONDARY', permissions: (req.header('x-test-perms') ?? 'settings.view,settings.edit').split(',').filter(Boolean) }; };
stub('../dist/middleware/requireAdmin', {
  requireAdmin: (req, _s, n) => { asAdmin(req); n(); },
  requirePermission: (perm) => (req, res, n) => { asAdmin(req); return req.admin.permissions.includes(perm) ? n() : res.status(403).json({ error: 'no permission' }); },
});

require('express-async-errors');
const express = require('express');
let server, base;
before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/legal', require('../dist/routes/legal').default);
  app.use('/api/admin/legal', require('../dist/routes/admin/legal').default);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, code: err.code }));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));
beforeEach(() => fx.reset());

const call = (method, path, body, headers = {}) => fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const PAGE = { title: 'Terms of Service', lastUpdated: '22 December 2026', body: '## 1. Using Piitrade\n\nBe kind.' };

test('legal: nothing saved means the built-in text applies', async () => {
  const r = await (await call('GET', '/api/legal/terms')).json();
  assert.deepEqual(r, { slug: 'terms', custom: false });
});

test('legal: unknown pages are 404', async () => {
  assert.equal((await call('GET', '/api/legal/secret')).status, 404);
  assert.equal((await call('PUT', '/api/admin/legal/secret', PAGE)).status, 404);
});

test('legal: an admin saves a page and the public sees it; reverting restores the built-in text', async () => {
  const put = await call('PUT', '/api/admin/legal/terms', PAGE);
  assert.equal(put.status, 200);
  const pub = await (await call('GET', '/api/legal/terms')).json();
  assert.deepEqual(pub, { slug: 'terms', custom: true, ...PAGE });
  // other pages are untouched
  assert.equal((await (await call('GET', '/api/legal/privacy')).json()).custom, false);
  const list = await (await call('GET', '/api/admin/legal')).json();
  assert.deepEqual(list.pages.map((p) => [p.slug, p.custom]), [['terms', true], ['privacy', false], ['dmca', false]]);
  // edit again (upsert) then revert
  await call('PUT', '/api/admin/legal/terms', { ...PAGE, body: 'New text' });
  assert.equal((await (await call('GET', '/api/legal/terms')).json()).body, 'New text');
  assert.equal((await call('DELETE', '/api/admin/legal/terms')).status, 200);
  assert.equal((await (await call('GET', '/api/legal/terms')).json()).custom, false);
  assert.equal((await call('DELETE', '/api/admin/legal/terms')).status, 200); // reverting twice is harmless
});

test('legal: input is validated', async () => {
  for (const bad of [{ ...PAGE, title: '' }, { ...PAGE, lastUpdated: ' ' }, { ...PAGE, body: '   ' }, { ...PAGE, body: 'x'.repeat(100_001) }, { ...PAGE, title: 'x'.repeat(121) }, null]) {
    const r = await call('PUT', '/api/admin/legal/privacy', bad);
    assert.equal(r.status, 400);
  }
  assert.equal((await (await call('GET', '/api/legal/privacy')).json()).custom, false);
});

test('legal: viewing needs settings.view, saving and reverting need settings.edit', async () => {
  const viewOnly = { 'x-test-perms': 'settings.view' };
  assert.equal((await call('GET', '/api/admin/legal', undefined, viewOnly)).status, 200);
  assert.equal((await call('PUT', '/api/admin/legal/dmca', PAGE, viewOnly)).status, 403);
  assert.equal((await call('DELETE', '/api/admin/legal/dmca', undefined, viewOnly)).status, 403);
  assert.equal((await call('GET', '/api/admin/legal', undefined, { 'x-test-perms': 'videos.view' })).status, 403);
});

test('legal: a damaged stored row falls back to the built-in text', async () => {
  fx.db.appSetting.push({ key: 'legal:dmca', value: '{not json', updatedAt: new Date(), updatedBy: 'x' });
  assert.equal((await (await call('GET', '/api/legal/dmca')).json()).custom, false);
});
