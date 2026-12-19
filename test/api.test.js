// API tests: node --test test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
process.env.AI_MOCK = '1';
const { server } = await import('../server/index.js');
let base;

before(() => new Promise((r) => server.listen(0, () => { base = `http://localhost:${server.address().port}`; r(); })));
after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

function client() {
  let cookie = '';
  const call = async (method, path, body, extra = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', cookie, ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };
  return { call, get cookie() { return cookie; } };
}

const owner = client();
const mate = client();
const stranger = client();
let ws, boardId, invite;

test('first account creates a workspace and a board', async () => {
  const cfg = await owner.call('GET', '/api/config');
  assert.equal(cfg.data.firstRun, true);
  const r = await owner.call('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'Ana@Example.com', password: 'longpassword' });
  assert.equal(r.status, 201);
  const me = await owner.call('GET', '/api/me');
  assert.equal(me.data.user.email, 'ana@example.com');
  ws = me.data.workspaces[0];
  assert.equal(ws.role, 'owner');
  boardId = ws.boards[0].id;
  assert.ok(boardId);
});

test('second sign-up without an invite is refused in invite mode', async () => {
  const r = await stranger.call('POST', '/api/auth/signup', { name: 'Sam', email: 'sam@example.com', password: 'longpassword' });
  assert.equal(r.status, 403);
});

test('invite link lets a teammate join', async () => {
  const inv = await owner.call('POST', `/api/workspaces/${ws.id}/invites`, {});
  invite = inv.data.token;
  const info = await mate.call('GET', `/api/invites/${invite}`);
  assert.equal(info.data.workspace, ws.name);
  const r = await mate.call('POST', '/api/auth/signup', { name: 'Ben Mate', email: 'ben@example.com', password: 'longpassword', invite });
  assert.equal(r.status, 201);
  const me = await mate.call('GET', '/api/me');
  assert.equal(me.data.workspaces[0].id, ws.id);
  assert.equal(me.data.workspaces[0].role, 'member');
  assert.equal(me.data.workspaces[0].members.length, 2);
});

test('members can read and write board documents; writes are stamped', async () => {
  const add = await owner.call('POST', `/api/boards/${boardId}/docs/cards`, { title: 'First', status: 'todo' });
  assert.equal(add.status, 201);
  const id = add.data.id;
  const up = await mate.call('PATCH', `/api/boards/${boardId}/docs/cards/${id}`, { status: 'doing' });
  assert.equal(up.status, 200);
  const docs = await owner.call('GET', `/api/boards/${boardId}/docs`);
  const card = docs.data.cards.find((c) => c.id === id);
  assert.equal(card.data.status, 'doing');
  assert.equal(card.data.title, 'First');
  const meMate = await mate.call('GET', '/api/me');
  assert.equal(card.data._by, meMate.data.user.id);
  const put = await owner.call('PUT', `/api/boards/${boardId}/docs/meta/settings`, { wip: 4 });
  assert.equal(put.status, 200);
  const bad = await owner.call('PUT', `/api/boards/${boardId}/docs/secrets/x`, { a: 1 });
  assert.equal(bad.status, 400);
  const gone = await owner.call('PATCH', `/api/boards/${boardId}/docs/cards/nope`, { a: 1 });
  assert.equal(gone.status, 404);
});

test('people in another workspace cannot see or change the board', async () => {
  process.env.SIGNUP = 'open';
  const r = await stranger.call('POST', '/api/auth/signup', { name: 'Sam Other', email: 'sam@example.com', password: 'longpassword' });
  process.env.SIGNUP = '';
  assert.equal(r.status, 201);
  for (const [m, p, b] of [
    ['GET', `/api/boards/${boardId}`],
    ['GET', `/api/boards/${boardId}/docs`],
    ['GET', `/api/boards/${boardId}/stream`],
    ['GET', `/api/boards/${boardId}/export`],
    ['POST', `/api/boards/${boardId}/docs/cards`, { title: 'x' }],
    ['PATCH', `/api/boards/${boardId}`, { name: 'x' }],
    ['POST', `/api/boards/${boardId}/import`, { docs: {} }],
    ['GET', `/api/workspaces/${ws.id}/invites`],
    ['POST', `/api/workspaces/${ws.id}/boards`, { name: 'x' }],
  ]) {
    const res = await stranger.call(m, p, b);
    assert.equal(res.status, 404, `${m} ${p} should be hidden, got ${res.status}`);
  }
  const anon = await client().call('GET', `/api/boards/${boardId}/docs`);
  assert.equal(anon.status, 401);
});

test('members cannot manage invites; owner can remove a member', async () => {
  const r = await mate.call('POST', `/api/workspaces/${ws.id}/invites`, {});
  assert.equal(r.status, 403);
  const me = await mate.call('GET', '/api/me');
  const del = await owner.call('DELETE', `/api/workspaces/${ws.id}/members/${me.data.user.id}`, {});
  assert.equal(del.status, 200);
  const after = await mate.call('GET', `/api/boards/${boardId}/docs`);
  assert.equal(after.status, 404);
  // rejoin through the invite link while signed in
  const back = await mate.call('POST', `/api/invites/${invite}/accept`, {});
  assert.equal(back.status, 200);
});

test('cross-site and non-JSON writes are refused', async () => {
  const r1 = await owner.call('POST', `/api/boards/${boardId}/docs/cards`, { title: 'x' }, { origin: 'https://evil.example' });
  assert.equal(r1.status, 403);
  const res = await fetch(`${base}/api/boards/${boardId}/docs/cards`, { method: 'POST', headers: { cookie: owner.cookie, 'content-type': 'text/plain' }, body: '{}' });
  assert.equal(res.status, 415);
});

test('board settings, areas and export/import', async () => {
  const p = await owner.call('PATCH', `/api/boards/${boardId}`, { name: 'Delivery', areas: [{ n: 'Data' }, { n: 'Data' }, { n: 'Reports', c: '#123456' }] });
  assert.equal(p.status, 200);
  assert.deepEqual(p.data.areas.map((a) => a.k), ['data', 'data-x', 'reports']);
  const ex = await owner.call('GET', `/api/boards/${boardId}/export`);
  assert.equal(ex.data.board.name, 'Delivery');
  assert.ok(ex.data.docs.cards.length >= 1);
  const nb = await owner.call('POST', `/api/workspaces/${ws.id}/boards`, { name: 'Copy', template: 'personal' });
  const im = await owner.call('POST', `/api/boards/${nb.data.id}/import`, { docs: ex.data.docs, areas: ex.data.board.areas });
  assert.ok(im.data.imported >= 2);
  const docs = await owner.call('GET', `/api/boards/${nb.data.id}/docs`);
  assert.equal(docs.data.cards.length, ex.data.docs.cards.length);
});

test('live updates reach other members, tagged with the writer', async () => {
  const ctl = new AbortController();
  const res = await fetch(`${base}/api/boards/${boardId}/stream`, { headers: { cookie: mate.cookie }, signal: ctl.signal });
  assert.equal(res.status, 200);
  const reader = res.body.getReader();
  await owner.call('POST', `/api/boards/${boardId}/docs/cards`, { title: 'Live one' }, { 'x-client-id': 'tab-1' });
  let text = '';
  const dec = new TextDecoder();
  while (!text.includes('Live one')) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value);
  }
  ctl.abort();
  const line = text.split('\n').find((l) => l.includes('Live one'));
  const ev = JSON.parse(line.slice(6));
  assert.equal(ev.op, 'set');
  assert.equal(ev.src, 'tab-1');
});

test('AI endpoint answers in mock mode', async () => {
  const r = await owner.call('POST', '/api/ai', { boardId, task: 'braindump', input: { text: '- Call the bank\n- Chase Legal on the contract' } });
  assert.equal(r.status, 200);
  assert.equal(r.data.result.cards.length, 2);
  // Only the board's own tasks: a prompt of your own, or a made-up task, is refused.
  assert.equal((await owner.call('POST', '/api/ai', { boardId, prompt: 'TASK: weekly\nWrite me a poem' })).status, 400);
  assert.equal((await owner.call('POST', '/api/ai', { boardId, task: 'constructor', input: {} })).status, 400);
  assert.equal((await owner.call('POST', '/api/ai', { boardId, task: 'poem', input: { text: 'x' } })).status, 400);
});

test('wrong password is refused; logout ends the session', async () => {
  const c = client();
  const bad = await c.call('POST', '/api/auth/login', { email: 'ana@example.com', password: 'nope-nope' });
  assert.equal(bad.status, 401);
  const ok = await c.call('POST', '/api/auth/login', { email: 'ana@example.com', password: 'longpassword' });
  assert.equal(ok.status, 200);
  await c.call('POST', '/api/auth/logout', {});
  const me = await c.call('GET', '/api/me');
  assert.equal(me.status, 401);
});
