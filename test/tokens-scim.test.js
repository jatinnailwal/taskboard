// Personal API tokens for scripts, and SCIM: people added and switched off by a company's identity provider.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
process.env.NODE_ENV = 'test';
process.env.EMAIL_PROVIDER = 'log';
const { server } = await import('../server/index.js');

let base;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  process.env.PUBLIC_URL = base;
});
after(async () => {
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
const withToken = (t) => async (method, path, body) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const scimCall = (secret) => async (method, path, body) => {
  const res = await fetch(base + '/api/scim/v2' + path, { method, headers: { 'content-type': 'application/scim+json', authorization: `Bearer ${secret}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, type: res.headers.get('content-type'), data: text ? JSON.parse(text) : null };
};

const ana = client();
let ws, boardId;

test('set up', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  ws = (await ana('GET', '/api/me')).data.workspaces[0];
  boardId = ws.boards[0].id;
});

test('API tokens: shown once, work for scripts, read-only ones only read, removed ones stop', async () => {
  assert.equal((await ana('POST', '/api/me/tokens', { name: '' })).status, 400);
  assert.equal((await ana('POST', '/api/me/tokens', { name: 'x', days: 7 })).status, 400);
  const made = await ana('POST', '/api/me/tokens', { name: 'Nightly export' });
  assert.equal(made.status, 201);
  assert.match(made.data.token, /^tb_/);
  assert.ok(made.data.expiresAt > Date.now() + 89 * 864e5, '90 days unless chosen otherwise');
  const list = (await ana('GET', '/api/me/tokens')).data.tokens;
  assert.equal(list.length, 1);
  assert.equal(list[0].token, undefined, 'the token itself is never shown again');

  const bot = withToken(made.data.token);
  assert.equal((await bot('GET', '/api/me')).data.user.email, 'ana@example.com');
  assert.equal((await bot('GET', '/api/me')).data.user.tokenId, undefined);
  assert.equal((await bot('PUT', `/api/boards/${boardId}/docs/cards/t1`, { title: 'Made by a script', status: 'todo' })).status, 200);
  // A token can't change the account, make tokens or sign in elsewhere.
  for (const [m, p, b] of [['GET', '/api/me/tokens'], ['POST', '/api/me/tokens', { name: 'more' }], ['PATCH', '/api/me', { name: 'Hacked' }], ['POST', '/api/auth/logout', {}], ['GET', '/api/me/sessions']]) {
    assert.equal((await bot(m, p, b)).status, 403, `${m} ${p}`);
  }
  assert.equal((await bot('POST', `/api/workspaces/${ws.id}/scim`, {})).status, 403, 'nor make a SCIM secret');

  const ro = (await ana('POST', '/api/me/tokens', { name: 'Dashboard', readOnly: true, days: 30 })).data;
  const reader = withToken(ro.token);
  assert.equal((await reader('GET', `/api/boards/${boardId}/docs`)).status, 200);
  const write = await reader('PUT', `/api/boards/${boardId}/docs/cards/t2`, { title: 'Nope', status: 'todo' });
  assert.equal(write.status, 403);
  assert.match(write.data.error, /can only read/);

  assert.equal((await ana('DELETE', `/api/me/tokens/${made.data.id}`)).status, 200);
  const gone = await bot('GET', '/api/me');
  assert.equal(gone.status, 401);
  assert.match(gone.data.error, /not valid/);
  assert.equal((await withToken('tb_made-up-token-that-is-long-enough')('GET', '/api/me')).status, 401);
  const log = (await ana('GET', `/api/workspaces/${ws.id}/audit`)).data.rows.map((r) => r.action);
  assert.ok(log.includes('Made an API token') && log.includes('Removed an API token'));
});

let secret, scim;
test('SCIM: an admin makes a secret; wrong secrets are refused', async () => {
  assert.equal((await scimCall('scim_wrong-wrong-wrong-wrong-wrong')('GET', '/Users')).status, 401);
  const made = await ana('POST', `/api/workspaces/${ws.id}/scim`, {});
  assert.equal(made.status, 200);
  secret = made.data.token;
  assert.equal(made.data.url, `${base}/api/scim/v2`);
  scim = scimCall(secret);
  const cfg = await scim('GET', '/ServiceProviderConfig');
  assert.equal(cfg.status, 200);
  assert.match(cfg.type, /application\/scim\+json/);
  assert.equal(cfg.data.patch.supported, true);
  const all = await scim('GET', '/Users');
  assert.equal(all.data.totalResults, 1, 'the owner is listed');
  assert.equal(all.data.Resources[0].userName, 'ana@example.com');
});

let kim;
test('SCIM: add a person, find them, rename them; they can sign in with a work account only', async () => {
  const add = await scim('POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'Kim.Lee@example.com', externalId: 'okta-123', name: { givenName: 'Kim', familyName: 'Lee' }, active: true });
  assert.equal(add.status, 201, JSON.stringify(add.data));
  kim = add.data;
  assert.equal(kim.userName, 'kim.lee@example.com');
  assert.equal(kim.displayName, 'Kim Lee');
  assert.equal(kim.active, true);
  assert.equal((await scim('POST', '/Users', { userName: 'kim.lee@example.com' })).status, 409);
  const found = await scim('GET', '/Users?filter=' + encodeURIComponent('userName eq "KIM.LEE@example.com"'));
  assert.equal(found.data.totalResults, 1);
  assert.equal(found.data.Resources[0].externalId, 'okta-123');
  assert.equal((await scim('GET', '/Users?filter=' + encodeURIComponent('externalId eq "okta-123"'))).data.totalResults, 1);
  assert.equal((await scim('GET', '/Users?filter=' + encodeURIComponent('title co "x"'))).status, 400);

  const people = (await ana('GET', '/api/me')).data.workspaces[0].members.map((m) => m.email);
  assert.ok(people.includes('kim.lee@example.com'), 'a member of the workspace');
  assert.equal((await client()('POST', '/api/auth/login', { email: 'kim.lee@example.com', password: '' })).status, 401, 'no password to guess');

  const renamed = await scim('PATCH', `/Users/${kim.id}`, { schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'], Operations: [{ op: 'Replace', path: 'name.familyName', value: 'Park' }] });
  assert.equal(renamed.data.displayName, 'Kim Park');
});

test('SCIM: switching someone off removes them from the workspace and signs them out; on brings them back', async () => {
  // Entra sends "False" as a string.
  const off = await scim('PATCH', `/Users/${kim.id}`, { Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
  assert.equal(off.status, 200);
  assert.equal(off.data.active, false);
  let people = (await ana('GET', '/api/me')).data.workspaces[0].members.map((m) => m.email);
  assert.ok(!people.includes('kim.lee@example.com'));
  assert.equal((await scim('GET', `/Users/${kim.id}`)).data.active, false, 'still known to the identity provider');

  const on = await scim('PATCH', `/Users/${kim.id}`, { Operations: [{ op: 'replace', value: { active: true } }] });
  assert.equal(on.data.active, true);
  people = (await ana('GET', '/api/me')).data.workspaces[0].members.map((m) => m.email);
  assert.ok(people.includes('kim.lee@example.com'));

  // The owner can't be switched off from outside.
  const me = (await ana('GET', '/api/me')).data.user.id;
  const owner = await scim('PATCH', `/Users/${me}`, { Operations: [{ op: 'replace', path: 'active', value: false }] });
  assert.equal(owner.status, 400);
  assert.equal(owner.data.schemas[0], 'urn:ietf:params:scim:api:messages:2.0:Error');

  assert.equal((await scim('DELETE', `/Users/${kim.id}`)).status, 204);
  assert.equal((await scim('GET', `/Users/${kim.id}`)).status, 404);
  const log = (await ana('GET', `/api/workspaces/${ws.id}/audit`)).data.rows.map((r) => r.action);
  for (const a of ['Account made by the identity provider', 'Switched off by the identity provider', 'Added by the identity provider', 'Name changed by the identity provider']) assert.ok(log.includes(a), a);
});

test('SCIM: an existing account is linked, and switching it off signs it out everywhere', async () => {
  const inv = await ana('POST', `/api/workspaces/${ws.id}/invites`, { role: 'member' });
  const lou = client();
  await lou('POST', '/api/auth/signup', { name: 'Lou Password', email: 'lou@example.com', password: 'longpassword', invite: inv.data.token });
  const tok = (await lou('POST', '/api/me/tokens', { name: 'Lou script' })).data.token;
  const linked = await scim('POST', '/Users', { userName: 'lou@example.com', name: { formatted: 'Lou Password' } });
  assert.equal(linked.status, 201);
  assert.equal(linked.data.active, true);
  assert.equal((await scim('PUT', `/Users/${linked.data.id}`, { userName: 'lou@example.com', active: false })).data.active, false);
  assert.equal((await lou('GET', '/api/me')).status, 401, 'signed out: no workspace left');
  assert.equal((await withToken(tok)('GET', '/api/me')).status, 401, 'and the token stopped');
});

test('SCIM: a person in another workspace is invisible; turning SCIM off stops the secret', async () => {
  process.env.SIGNUP = 'open';
  const olly = client();
  await olly('POST', '/api/auth/signup', { name: 'Olly', email: 'olly@example.com', password: 'longpassword' });
  process.env.SIGNUP = '';
  const ollyId = (await olly('GET', '/api/me')).data.user.id;
  assert.equal((await scim('GET', `/Users/${ollyId}`)).status, 404);
  assert.equal((await scim('PATCH', `/Users/${ollyId}`, { Operations: [{ op: 'replace', path: 'active', value: false }] })).status, 404);
  assert.equal((await ana('DELETE', `/api/workspaces/${ws.id}/scim`)).status, 200);
  assert.equal((await scim('GET', '/Users')).status, 401);
});
