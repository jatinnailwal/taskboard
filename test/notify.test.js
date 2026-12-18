// Email alerts, morning email, Teams/Slack webhooks and adding cards from other apps.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createHmac } from 'node:crypto';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.WEBHOOK_ALLOW_HTTP = '1';
process.env.PUBLIC_URL = 'http://tb.test';
const { server, runDigests } = await import('../server/index.js');
const { sentEmails } = await import('../server/notify.js');

let base, hookBase;
const received = [];
const hookServer = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => { received.push(Object.assign(JSON.parse(b), { _headers: req.headers, _raw: b })); res.end('ok'); });
});
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await new Promise((r) => hookServer.listen(0, r));
  hookBase = `http://localhost:${hookServer.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await new Promise((r) => hookServer.close(r));
});

function client() {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
}
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 30)); } return false; };

const ana = client();
const ben = client();
let boardId, benId;

test('set up a workspace with two people', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = await ana('GET', '/api/me');
  const ws = me.data.workspaces[0];
  boardId = ws.boards[0].id;
  const inv = await ana('POST', `/api/workspaces/${ws.id}/invites`, {});
  await ben('POST', '/api/auth/signup', { name: 'Ben Mate', email: 'ben@example.com', password: 'longpassword', invite: inv.data.token });
  const r = await ben('PATCH', '/api/me', { tz: 'Asia/Dubai', digestTime: '07:30' });
  assert.equal(r.status, 200);
  benId = (await ben('GET', '/api/me')).data.user.id;
  assert.equal((await ben('PATCH', '/api/me', { digestTime: '7am' })).status, 400);
});

test('assigning a card to someone emails them; assigning yourself does not', async () => {
  const before = sentEmails().length;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/c1`, { title: 'Payroll file', status: 'todo', assignee: benId, due: '2026-12-15', priority: 'P1' });
  const mail = sentEmails().at(-1);
  assert.equal(sentEmails().length, before + 1);
  assert.equal(mail.to, 'ben@example.com');
  assert.match(mail.subject, /Ana Owner assigned you: Payroll file/);
  assert.match(mail.html, /http:\/\/tb\.test\/b\//);
  await ana('PATCH', `/api/boards/${boardId}/docs/cards/c1`, { status: 'doing' });
  await ben('PUT', `/api/boards/${boardId}/docs/cards/c2`, { title: 'Mine', status: 'todo', assignee: benId });
  assert.equal(sentEmails().length, before + 1);
  await ben('PATCH', '/api/me', { alerts: false });
  await ana('PUT', `/api/boards/${boardId}/docs/cards/c3`, { title: 'Quiet one', status: 'todo', assignee: benId });
  assert.equal(sentEmails().length, before + 1);
  await ben('PATCH', '/api/me', { alerts: true });
});

test('board activity goes to a webhook; only admins manage webhooks', async () => {
  assert.equal((await ana('POST', `/api/boards/${boardId}/hooks`, { url: 'ftp://example.com/x' })).status, 400);
  assert.equal((await ben('POST', `/api/boards/${boardId}/hooks`, { url: hookBase + '/hook' })).status, 403);
  assert.equal((await ana('POST', `/api/boards/${boardId}/hooks`, { url: hookBase + '/hook', events: 'all' })).status, 200);
  await ben('PUT', `/api/boards/${boardId}/docs/moves/m1`, { card: 'c1', title: 'Payroll file', from: 'doing', to: 'done', comment: 'Sent to finance', kind: 'move', at: new Date().toISOString() });
  assert.ok(await until(() => received.some((r) => /Ben Mate moved “Payroll file” from In progress to Completed: Sent to finance/.test(r.text))));
  const list = await ana('GET', `/api/boards/${boardId}/integrations`);
  assert.equal(list.data.hooks.length, 1);
  assert.equal(list.data.hooks[0].last, 'ok');
  assert.ok(!list.data.hooks[0].url.includes('/hook'), 'full webhook address is not shown again');
  const t = await ana('POST', `/api/boards/${boardId}/hooks/${list.data.hooks[0].id}/test`, {});
  assert.equal(t.status, 200);
  assert.ok(await until(() => received.some((r) => r.event === 'test')));
});

// What a receiving app does (Standard Webhooks): HMAC-SHA256 of "id.timestamp.body" with the secret after "whsec_".
function verify(secret, r) {
  const h = r._headers;
  const want = createHmac('sha256', Buffer.from(secret.slice(6), 'base64')).update(`${h['webhook-id']}.${h['webhook-timestamp']}.${r._raw}`).digest('base64');
  return h['webhook-signature'] === 'v1,' + want;
}

test('webhook messages are signed with a secret shown once; admins can replace it', async () => {
  const add = await ana('POST', `/api/boards/${boardId}/hooks`, { url: hookBase + '/signed' });
  assert.match(add.data.secret, /^whsec_[A-Za-z0-9+/]{32}$/);
  const list = await ana('GET', `/api/boards/${boardId}/integrations`);
  const h = list.data.hooks[list.data.hooks.length - 1];
  assert.ok(h.signed && !JSON.stringify(list.data).includes('whsec_'), 'the list says it is signed but never shows the secret');

  const n = received.length;
  assert.equal((await ana('POST', `/api/boards/${boardId}/hooks/${h.id}/test`, {})).status, 200);
  assert.ok(await until(() => received.length > n));
  const msg = received[received.length - 1];
  assert.ok(verify(add.data.secret, msg), 'the signature checks out with the secret');
  assert.match(msg._headers['webhook-id'], /^msg_/);
  assert.ok(Math.abs(Number(msg._headers['webhook-timestamp']) - Date.now() / 1000) < 60);
  assert.ok(!verify('whsec_' + Buffer.alloc(24).toString('base64'), msg), 'a wrong secret does not');

  // Only admins make a new secret; the old one stops working.
  assert.equal((await ben('POST', `/api/boards/${boardId}/hooks/${h.id}/secret`, {})).status, 403);
  assert.equal((await ana('POST', `/api/boards/${boardId}/hooks/nope/secret`, {})).status, 404);
  const again = await ana('POST', `/api/boards/${boardId}/hooks/${h.id}/secret`, {});
  assert.notEqual(again.data.secret, add.data.secret);
  const m = received.length;
  await ana('POST', `/api/boards/${boardId}/hooks/${h.id}/test`, {});
  assert.ok(await until(() => received.length > m));
  const next = received[received.length - 1];
  assert.ok(verify(again.data.secret, next) && !verify(add.data.secret, next));
  await ana('DELETE', `/api/boards/${boardId}/hooks/${h.id}`);
});

test('webhook addresses inside the network are refused in normal mode', async () => {
  process.env.WEBHOOK_ALLOW_HTTP = '';
  for (const url of ['https://localhost/x', 'https://10.0.0.5/x', 'https://192.168.1.2/x', 'http://example.com/x']) {
    assert.equal((await ana('POST', `/api/boards/${boardId}/hooks`, { url })).status, 400, url);
  }
  process.env.WEBHOOK_ALLOW_HTTP = '1';
});

test('cards can be added by email or from another app through the board address', async () => {
  assert.equal((await ben('POST', `/api/boards/${boardId}/inbox`, {})).status, 403);
  const r = await ana('POST', `/api/boards/${boardId}/inbox`, {});
  const path = new URL(r.data.url).pathname;
  const anon = client();
  const a = await anon('POST', path, { Subject: 'Fwd: RE: Renew the office lease p1', TextBody: 'Landlord wants an answer', FromFull: { Email: 'BEN@example.com' } });
  assert.equal(a.status, 201);
  const form = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'subject=Order+new+laptops&body-plain=Two+for+the+team&sender=someone%40else.com' });
  assert.equal(form.status, 201);
  assert.equal((await anon('POST', '/api/in/wrong-token', { title: 'x' })).status, 404);
  const docs = (await ana('GET', `/api/boards/${boardId}/docs`)).data;
  const lease = docs.cards.find((c) => c.data.title === 'Renew the office lease');
  assert.ok(lease);
  assert.equal(lease.data.priority, 'P1');
  assert.equal(lease.data.assignee, benId);
  assert.equal(lease.data.status, 'sort');
  assert.equal(lease.data.note, 'Landlord wants an answer');
  const laptops = docs.cards.find((c) => c.data.title === 'Order new laptops');
  assert.equal(laptops.data.assignee, '');
  assert.ok(docs.moves.some((m) => m.data.changes === 'Added by email from someone@else.com'));
  await ana('DELETE', `/api/boards/${boardId}/inbox`, {});
  assert.equal((await anon('POST', path, { title: 'x' })).status, 404);
});

test('morning email: once per work day, after the chosen time, only when cards need you', async () => {
  // Tuesday 15 Dec 2026. 07:00 in Dubai is too early, 08:30 sends.
  assert.equal(await runDigests(new Date('2026-12-15T03:00:00Z')), 0);
  const n = sentEmails().length;
  assert.equal(await runDigests(new Date('2026-12-15T04:30:00Z')), 1);
  const mail = sentEmails().at(-1);
  assert.equal(mail.to, 'ben@example.com');
  assert.match(mail.subject, /Your cards today:/);
  assert.match(mail.text, /Payroll file|Renew the office lease/);
  assert.equal(await runDigests(new Date('2026-12-15T05:30:00Z')), 0, 'no second email the same day');
  assert.equal(await runDigests(new Date('2026-12-19T05:30:00Z')), 0, 'no email on Saturday');
  assert.equal(sentEmails().length, n + 1);
  await ben('PATCH', '/api/me', { digest: false });
  assert.equal(await runDigests(new Date('2026-12-16T05:30:00Z')), 0);
});
