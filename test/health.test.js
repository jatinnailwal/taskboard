// Server health in the app: who may see it, what it shows, and sending failed messages again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.AI_MOCK = '1';
process.env.SIGNUP = 'open';
delete process.env.SERVER_ADMINS;
const { server, queue } = await import('../server/index.js');

let base;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  delete process.env.SERVER_ADMINS;
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function client() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}

const first = client();
const second = client();
const waitFor = async (check) => { for (let i = 0; i < 50 && !check(); i++) await new Promise((r) => setTimeout(r, 20)); };

test('the first account sees server health; others get "not found"', async () => {
  await first('POST', '/api/auth/signup', { name: 'Ana First', email: 'ana@example.com', password: 'longpassword' });
  await second('POST', '/api/auth/signup', { name: 'Bo Second', email: 'bo@example.com', password: 'longpassword' });
  assert.equal((await first('GET', '/api/me')).data.serverAdmin, true);
  assert.equal((await second('GET', '/api/me')).data.serverAdmin, false);

  const h = await first('GET', '/api/server/health');
  assert.equal(h.status, 200);
  assert.equal(h.data.aiLabel, 'test answers');
  assert.ok(h.data.counts.users >= 2 && 'queue' in h.data && Array.isArray(h.data.failed));
  assert.equal((await second('GET', '/api/server/health')).status, 404);
  assert.equal((await second('POST', '/api/server/retry', {})).status, 404);
  assert.equal((await client()('GET', '/api/server/health')).status, 401);
});

test('SERVER_ADMINS picks the people instead of the first account', async () => {
  process.env.SERVER_ADMINS = ' BO@example.com , someone@else.com';
  try {
    assert.equal((await first('GET', '/api/me')).data.serverAdmin, false);
    assert.equal((await second('GET', '/api/me')).data.serverAdmin, true);
    assert.equal((await first('GET', '/api/server/health')).status, 404);
    assert.equal((await second('GET', '/api/server/health')).status, 200);
  } finally {
    delete process.env.SERVER_ADMINS;
  }
});

test('failed messages are listed and can be sent again', async () => {
  let tries = 0;
  queue.handle('test-fail', () => { tries++; throw Object.assign(new Error('The other service said no'), { permanent: true }); });
  queue.add('test-fail', { n: 1 });
  await waitFor(() => tries === 1);

  const h = await first('GET', '/api/server/health');
  const job = h.data.failed.find((j) => j.kind === 'test-fail');
  assert.ok(job, 'the failed message is listed');
  assert.equal(job.error, 'The other service said no');
  assert.ok(h.data.queue.failed >= 1);

  const r = await first('POST', '/api/server/retry', {});
  assert.ok(r.data.retried >= 1);
  await waitFor(() => tries === 2);
  assert.equal(tries, 2, 'it was sent again at once');

  // It is recorded in the audit log of Ana's workspace.
  const me = await first('GET', '/api/me');
  const audit = await first('GET', `/api/workspaces/${me.data.workspaces[0].id}/audit`);
  assert.ok(audit.data.rows.some((r) => r.action === 'Sent failed messages again'));
});
