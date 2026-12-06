const assert = require('node:assert/strict');
const test = require('node:test');
const { app, parseIdentification } = require('../worker');

test('health endpoint responds successfully', async (t) => {
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());

  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test('parseIdentification accepts JSON and code fences defensively', () => {
  assert.deepEqual(
    parseIdentification('```json\n{"suggestedTitle":"Red Chair","description":"Wooden chair"}\n```'),
    { suggestedTitle: 'Red Chair', description: 'Wooden chair' },
  );
  assert.deepEqual(parseIdentification('not json'), { suggestedTitle: 'not json', description: 'not json' });
});
