// Forgotten passwords, the "For you" bell and @mentions, "My work", and the example board.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.PUBLIC_URL = 'http://tb.test';
const { server, mentionsIn } = await import('../server/index.js');
const { sentEmails } = await import('../server/notify.js');
const { exampleDocs } = await import('../server/example.js');

let base;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  call.forget = () => { cookie = ''; };
  return call;
}

const ana = client();
const ben = client();
const cy = client();
let wsId, boardId, anaId, benId, cyId;

test('set up a workspace with three people', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = await ana('GET', '/api/me');
  anaId = me.data.user.id;
  wsId = me.data.workspaces[0].id;
  boardId = me.data.workspaces[0].boards[0].id;
  const inv = await ana('POST', `/api/workspaces/${wsId}/invites`, {});
  await ben('POST', '/api/auth/signup', { name: 'Ben Mate', email: 'ben@example.com', password: 'longpassword', invite: inv.data.token });
  await cy('POST', '/api/auth/signup', { name: 'Cy Ben', email: 'cy.b@example.com', password: 'longpassword', invite: inv.data.token });
  benId = (await ben('GET', '/api/me')).data.user.id;
  cyId = (await cy('GET', '/api/me')).data.user.id;
});

test('@mentions match a unique first name or the start of an email', () => {
  const people = [{ id: 1, name: 'Sara Khan', email: 'sara.k@x.com' }, { id: 2, name: 'Omar Ali', email: 'oa@x.com' }, { id: 3, name: 'Omar Said', email: 'osaid@x.com' }];
  assert.deepEqual([...mentionsIn('Thanks @Sara, can @osaid look?', people)], [1, 3]);
  assert.deepEqual([...mentionsIn('@omar is two people', people)], []);
  assert.deepEqual([...mentionsIn('ask @sara.k.', people)], [1]);
  assert.deepEqual([...mentionsIn('mail sara@x.com', people)], []);
});

test('the bell: given a card, a comment on it, a move, and a mention', async () => {
  const card = (id, data) => ana('PUT', `/api/boards/${boardId}/docs/cards/${id}`, data);
  const move = (who, id, data) => who('PUT', `/api/boards/${boardId}/docs/moves/${id}`, { at: new Date().toISOString(), ...data });
  await card('k1', { title: 'Payroll file', status: 'todo', assignee: benId, priority: 'P1' });
  await move(ana, 'm1', { card: 'k1', kind: 'note', title: 'Payroll file', comment: 'Numbers are in the shared folder' });
  await move(ana, 'm2', { card: 'k1', kind: 'move', title: 'Payroll file', from: 'todo', to: 'doing' });
  await move(ana, 'm3', { card: 'k1', kind: 'note', title: 'Payroll file', comment: 'Can @cy.b check the totals?' });
  // Ben writing on his own card tells nobody.
  await move(ben, 'm4', { card: 'k1', kind: 'note', title: 'Payroll file', comment: 'On it' });

  const b = (await ben('GET', '/api/notifications')).data;
  assert.deepEqual(b.items.map((x) => x.kind), ['comment', 'moved', 'comment', 'assigned']);
  assert.equal(b.unseen, 4);
  assert.equal(b.items.at(-1).text, 'Ana Owner gave you “Payroll file”');
  assert.match(b.items[1].text, /moved “Payroll file” from .+ to .+/);
  assert.equal(b.items[0].boardName, (await ana('GET', `/api/boards/${boardId}`)).data.board.name);
  assert.equal(b.items[0].card, 'k1');

  const c = (await cy('GET', '/api/notifications')).data;
  assert.deepEqual(c.items.map((x) => x.kind), ['mention']);
  assert.match(c.items[0].text, /^Ana Owner mentioned you on “Payroll file”: Can @cy\.b check/);
  assert.equal((await ana('GET', '/api/notifications')).data.items.length, 0);

  // Marking one, then all, as seen; nobody can mark someone else's.
  await cy('POST', '/api/notifications/seen', { ids: [b.items[0].id] });
  assert.equal((await ben('GET', '/api/notifications')).data.unseen, 4);
  await ben('POST', '/api/notifications/seen', { ids: [b.items[0].id] });
  assert.equal((await ben('GET', '/api/notifications')).data.unseen, 3);
  await ben('POST', '/api/notifications/seen', {});
  assert.equal((await ben('GET', '/api/notifications')).data.unseen, 0);
});

test('the bell only shows boards you can still see', async () => {
  assert.equal((await cy('GET', '/api/notifications')).data.items.length, 1);
  assert.equal((await ana('DELETE', `/api/workspaces/${wsId}/members/${cyId}`)).status, 200);
  assert.equal((await cy('GET', '/api/notifications')).data.items.length, 0);
});

test('my work lists open cards given to you on every board', async () => {
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k2`, { title: 'Finished', status: 'done', assignee: benId });
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k3`, { title: 'Big project', status: 'todo', type: 'epic', assignee: benId });
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k4`, { title: 'Vendor reply', status: 'waiting', waiting: 'Acme', due: '2026-01-05', assignee: benId });
  const r = await ana('POST', `/api/workspaces/${wsId}/boards`, { name: 'Second board' });
  await ana('PUT', `/api/boards/${r.data.id}/docs/cards/z1`, { title: 'Elsewhere', status: 'doing', assignee: benId });
  const items = (await ben('GET', '/api/my-work')).data.items;
  assert.deepEqual(items.map((x) => x.title).sort(), ['Elsewhere', 'Payroll file', 'Vendor reply']);
  const v = items.find((x) => x.id === 'k4');
  assert.deepEqual([v.board, v.status, v.waiting, v.due], [boardId, 'waiting', 'Acme', '2026-01-05']);
  assert.equal(items.find((x) => x.id === 'z1').boardName, 'Second board');
  assert.equal((await ana('GET', '/api/my-work')).data.items.length, 0);
});

test('getting started: first steps, and the example board', async () => {
  const fresh = client();
  process.env.SIGNUP = 'open';
  await fresh('POST', '/api/auth/signup', { name: 'Dee New', email: 'dee@example.com', password: 'longpassword' });
  process.env.SIGNUP = '';
  let ws = (await fresh('GET', '/api/me')).data.workspaces[0];
  assert.deepEqual(ws.start, { card: false, moved: false, invited: false });

  const r = await fresh('POST', `/api/workspaces/${ws.id}/boards`, { name: 'Example board', template: 'example' });
  assert.equal(r.status, 201);
  const docs = (await fresh('GET', `/api/boards/${r.data.id}/docs`)).data;
  assert.equal(docs.cards.length, exampleDocs('x').cards.length);
  assert.equal(docs.ideas.length, exampleDocs('x').ideas.length);
  // Example cards don't count as your first card.
  ws = (await fresh('GET', '/api/me')).data.workspaces[0];
  assert.equal(ws.start.card, false);

  const own = ws.boards.find((b) => b.name !== 'Example board').id;
  await fresh('PUT', `/api/boards/${own}/docs/cards/a1`, { title: 'Mine', status: 'todo' });
  await fresh('PUT', `/api/boards/${own}/docs/moves/a1m`, { card: 'a1', kind: 'move', from: 'todo', to: 'doing', at: new Date().toISOString() });
  await fresh('POST', `/api/workspaces/${ws.id}/invites`, {});
  assert.deepEqual((await fresh('GET', '/api/me')).data.workspaces[0].start, { card: true, moved: true, invited: true });
});

test('the example board uses only areas and columns the board has', () => {
  const { cards, moves } = exampleDocs('u1');
  const ids = new Set(cards.map((c) => c.id));
  for (const c of cards) {
    assert.ok(['todo', 'doing', 'waiting', 'done', 'dropped'].includes(c.data.status), c.id);
    assert.equal(c.data.source, 'example');
    if (c.data.parent) assert.ok(ids.has(c.data.parent), c.id);
  }
  for (const m of moves) assert.ok(ids.has(m.data.card), m.id);
});

test('forgot password: one link by email, it works once, and signs out other devices', async () => {
  const other = client();
  await other('POST', '/api/auth/login', { email: 'ben@example.com', password: 'longpassword' });
  assert.equal((await other('GET', '/api/me')).status, 200);

  const n = sentEmails().length;
  const anon = client();
  assert.deepEqual((await anon('POST', '/api/auth/forgot', { email: 'nobody@example.com' })).data, { ok: true });
  assert.equal(sentEmails().length, n);
  assert.deepEqual((await anon('POST', '/api/auth/forgot', { email: ' BEN@example.com ' })).data, { ok: true });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(sentEmails().length, n + 1);
  const mail = sentEmails().at(-1);
  assert.equal(mail.to, 'ben@example.com');
  const tok = mail.html.match(/http:\/\/tb\.test\/reset\/([A-Za-z0-9_-]+)/)[1];

  assert.equal((await anon('GET', `/api/auth/reset/${tok}`)).status, 200);
  assert.equal((await anon('GET', '/api/auth/reset/nottherighttoken')).status, 410);
  assert.equal((await anon('POST', '/api/auth/reset', { token: tok, password: 'short' })).status, 400);
  assert.equal((await anon('POST', '/api/auth/reset', { token: tok, password: 'brand-new-password' })).status, 200);
  // Signed in with the new password, signed out everywhere else, and the link is used up.
  assert.equal((await anon('GET', '/api/me')).data.user.email, 'ben@example.com');
  assert.equal((await other('GET', '/api/me')).status, 401);
  assert.equal((await ben('GET', '/api/me')).status, 401);
  assert.equal((await anon('POST', '/api/auth/reset', { token: tok, password: 'another-password' })).status, 410);
  assert.equal((await ben('POST', '/api/auth/login', { email: 'ben@example.com', password: 'longpassword' })).status, 401);
  assert.equal((await ben('POST', '/api/auth/login', { email: 'ben@example.com', password: 'brand-new-password' })).status, 200);
});

test('changing your password signs out your other devices, not this one', async () => {
  const other = client();
  await other('POST', '/api/auth/login', { email: 'ana@example.com', password: 'longpassword' });
  const r = await ana('PATCH', '/api/me', { password: 'longpassword', newPassword: 'even-longer-password' });
  assert.equal(r.status, 200);
  assert.equal((await ana('GET', '/api/me')).status, 200);
  assert.equal((await other('GET', '/api/me')).status, 401);
});

test('cards saved with the old column names land in the merged columns', async () => {
  assert.equal((await ana('PUT', `/api/boards/${boardId}/docs/cards/old1`, { title: 'From an old page', status: 'sort' })).status, 200);
  assert.equal((await ana('PUT', `/api/boards/${boardId}/docs/cards/old2`, { title: 'Paused for now', status: 'hold' })).status, 200);
  const imp = await ana('POST', `/api/boards/${boardId}/import`, { docs: { cards: [{ id: 'old3', data: { title: 'Imported, paused', status: 'hold' } }] } });
  assert.equal(imp.status, 200);
  const docs = (await ana('GET', `/api/boards/${boardId}/docs`)).data.cards;
  const st = (id) => docs.find((c) => c.id === id).data.status;
  assert.deepEqual([st('old1'), st('old2'), st('old3')], ['todo', 'waiting', 'waiting']);
});
