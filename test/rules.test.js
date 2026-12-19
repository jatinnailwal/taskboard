// Board rules everyone must follow (checked by the server) and approvals for completing cards.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.AI_MOCK = '1';
const { server, runDueAlerts } = await import('../server/index.js');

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
  return async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}

const ana = client(), ben = client(), dee = client();
let wsId, boardId;
const ids = {};
const card = (c, id) => c('GET', `/api/boards/${boardId}/docs`).then((r) => (r.data.cards.find((x) => x.id === id) || {}).data);
const patch = (c, id, body) => c('PATCH', `/api/boards/${boardId}/docs/cards/${id}`, body);
const bell = async (c) => (await c('GET', '/api/notifications')).data.items;

test('only admins set the rules; everyone sees them', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = (await ana('GET', '/api/me')).data;
  wsId = me.workspaces[0].id;
  boardId = me.workspaces[0].boards[0].id;
  ids.ana = me.user.id;
  for (const [c, name, email] of [[ben, 'Ben Mate', 'ben@example.com'], [dee, 'Dee Mate', 'dee@example.com']]) {
    const inv = await ana('POST', `/api/workspaces/${wsId}/invites`, { role: 'member' });
    await c('POST', '/api/auth/signup', { name, email, password: 'longpassword', invite: inv.data.token });
    ids[name.split(' ')[0].toLowerCase()] = (await c('GET', '/api/me')).data.user.id;
  }
  assert.deepEqual((await ben('GET', `/api/boards/${boardId}`)).data.board.rules, { checklist: false, owner: false, approve: false });
  assert.equal((await ben('PUT', `/api/boards/${boardId}/rules`, { checklist: true })).status, 403);
  const r = await ana('PUT', `/api/boards/${boardId}/rules`, { checklist: true, owner: true, approve: true, other: true });
  assert.deepEqual(r.data.rules, { checklist: true, owner: true, approve: true });
  assert.deepEqual((await ben('GET', `/api/boards/${boardId}`)).data.board.rules, r.data.rules);
  const log = await ana('GET', `/api/workspaces/${wsId}/audit`);
  assert.ok(log.data.rows.some((x) => x.action === 'Changed board rules' && /checklist, owner, approve/.test(x.target)));
});

test('the checklist and owner rules stop a move, for any writer', async () => {
  assert.equal((await ben('PUT', `/api/boards/${boardId}/docs/cards/c1`, { title: 'Write the report', status: 'todo', checklist: [{ t: 'Draft', d: false }] })).status, 200);
  const noOwner = await patch(ben, 'c1', { status: 'doing' });
  assert.equal(noOwner.status, 409);
  assert.match(noOwner.data.error, /Give this card an owner/);
  assert.equal((await patch(ben, 'c1', { status: 'doing', assignee: ids.ben })).status, 200);
  // Admins follow the checklist rule too.
  const open = await patch(ana, 'c1', { status: 'done' });
  assert.equal(open.status, 409);
  assert.match(open.data.error, /Tick off every checklist step/);
  assert.equal((await card(ana, 'c1')).status, 'doing', 'nothing was saved');
  // Saving the card without moving it is fine.
  assert.equal((await patch(ben, 'c1', { due: '2026-12-31' })).status, 200);
});

test('with approvals on, members ask; an admin approves and the asker is told', async () => {
  await patch(ben, 'c1', { checklist: [{ t: 'Draft', d: true }] });
  const direct = await patch(ben, 'c1', { status: 'done' });
  assert.equal(direct.status, 409);
  assert.match(direct.data.error, /needs approval from an admin/);
  assert.equal((await ben('PUT', `/api/boards/${boardId}/docs/cards/c9`, { title: 'Straight to done', status: 'done' })).status, 409, 'not by creating it completed either');

  // Ben asks, pretending to be Dee: the request is recorded as his.
  assert.equal((await patch(ben, 'c1', { approval: { to: 'done', by: ids.dee, at: '2026-12-18T10:00:00Z' } })).status, 200);
  assert.equal((await card(ana, 'c1')).approval.by, ids.ben);
  const asked = (await bell(ana))[0];
  assert.equal(asked.kind, 'approval');
  assert.equal(asked.text, 'Ben Mate asked you to approve completing “Write the report” (1 of 1 steps done)', 'says what there is to check');
  assert.equal((await bell(ben)).filter((n) => n.kind === 'approval').length, 0, 'the asker is not told about their own request');

  // Another member can't withdraw Ben's request or complete the card.
  assert.equal((await patch(dee, 'c1', { approval: null })).status, 403);
  assert.equal((await patch(dee, 'c1', { status: 'done' })).status, 409);

  // Ana approves: complete, request cleared, Ben told.
  assert.equal((await patch(ana, 'c1', { status: 'done', approval: null })).status, 200);
  const done = await card(ana, 'c1');
  assert.equal(done.status, 'done');
  assert.equal(done.approval, null);
  assert.equal((await bell(ben))[0].text, 'Ana Owner approved “Write the report”. It is complete.');
});

test('an admin can send a request back; the asker can withdraw their own', async () => {
  await ben('PUT', `/api/boards/${boardId}/docs/cards/c2`, { title: 'Order the laptops', status: 'doing', assignee: ids.ben });
  await patch(ben, 'c2', { approval: { to: 'done', by: ids.ben, at: '2026-12-18T10:00:00Z' } });
  assert.equal((await patch(ana, 'c2', { approval: null })).status, 200);
  assert.equal((await card(ana, 'c2')).status, 'doing');
  assert.equal((await bell(ben))[0].text, 'Ana Owner sent “Order the laptops” back. It is not complete yet.');

  await patch(ben, 'c2', { approval: { to: 'done', by: ids.ben, at: '2026-12-18T11:00:00Z' } });
  const before = (await bell(ben)).length;
  assert.equal((await patch(ben, 'c2', { approval: null })).status, 200);
  assert.equal((await bell(ben)).length, before, 'withdrawing your own request tells nobody');
  assert.equal((await card(ana, 'c2')).approval, null);
});

test('no request for approval with open steps; unticking a step takes the request back', async () => {
  await ben('PUT', `/api/boards/${boardId}/docs/cards/c3`, { title: 'Book the venue', status: 'doing', assignee: ids.ben, checklist: [{ t: 'Call', d: true }, { t: 'Pay', d: false }] });
  const early = await patch(ben, 'c3', { approval: { to: 'done', by: ids.ben, at: '2026-12-18T10:00:00Z' } });
  assert.equal(early.status, 409);
  assert.match(early.data.error, /before asking for approval/);
  assert.equal((await card(ana, 'c3')).approval, undefined, 'nothing was saved');

  await patch(ben, 'c3', { checklist: [{ t: 'Call', d: true }, { t: 'Pay', d: true }] });
  assert.equal((await patch(ben, 'c3', { approval: { to: 'done', by: ids.ben, at: '2026-12-18T10:00:00Z' } })).status, 200);
  // Dee (not the asker, not an admin) unticks a step: allowed, and the request is taken back.
  assert.equal((await patch(dee, 'c3', { checklist: [{ t: 'Call', d: true }, { t: 'Pay', d: false }] })).status, 200);
  const after = await card(ana, 'c3');
  assert.equal(after.approval, null);
  assert.equal(after.status, 'doing');
});

test('with the rules off, members complete cards again', async () => {
  await ana('PUT', `/api/boards/${boardId}/rules`, {});
  assert.equal((await patch(ben, 'c2', { status: 'done' })).status, 200);
});

test('the owner hears in the bell when a due time passes, once', async () => {
  assert.equal((await ana('PUT', `/api/boards/${boardId}/docs/cards/c5`, { title: 'Send the slides', status: 'todo', assignee: ids.ben, due: '2027-01-05', dueTime: '15:00' })).status, 200);
  assert.equal(runDueAlerts(new Date('2027-01-05T14:59:00Z')), 0, 'not before the time');
  assert.equal(runDueAlerts(new Date('2027-01-05T15:00:30Z')), 1);
  assert.equal(runDueAlerts(new Date('2027-01-05T15:10:00Z')), 0, 'only once');
  assert.equal(runDueAlerts(new Date('2027-01-06T09:00:00Z')), 0, 'not on a later day');
  const late = (await bell(ben)).find((n) => n.kind === 'overdue');
  assert.equal(late.text, '“Send the slides” is overdue: it was due at 15:00 today.');
  assert.equal((await bell(ana)).filter((n) => n.kind === 'overdue').length, 0, 'only the owner');
  // A new due time can be late again; a completed card is left alone.
  assert.equal((await patch(ana, 'c5', { dueTime: '16:00' })).status, 200);
  assert.equal(runDueAlerts(new Date('2027-01-05T16:01:00Z')), 1);
  assert.equal((await patch(ana, 'c5', { dueTime: '17:00', status: 'dropped' })).status, 200);
  assert.equal(runDueAlerts(new Date('2027-01-05T17:01:00Z')), 0);
});
