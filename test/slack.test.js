// Slack direct messages, against a fake Slack.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.DB_FILE = ':memory:';
process.env.NODE_ENV = 'test';
process.env.PUBLIC_URL = 'http://tb.test';
process.env.SLACK_BOT_TOKEN = 'xoxb-test-token';

// The fake Slack knows Ben and Cy. Dee has no Slack account.
const people = { 'ben@example.com': 'U_BEN', 'cy@example.com': 'U_CY', 'ana@example.com': 'U_ANA' };
const calls = [];
let busyOnce = false, badToken = false;
const slack = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    const method = req.url.slice(1);
    const p = Object.fromEntries(new URLSearchParams(b));
    calls.push({ method, p, auth: req.headers.authorization });
    const send = (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (badToken) return send({ ok: false, error: 'invalid_auth' });
    if (method === 'chat.postMessage' && busyOnce) { busyOnce = false; res.statusCode = 429; res.setHeader('retry-after', '0'); return res.end(); }
    if (method === 'users.lookupByEmail') return people[p.email] ? send({ ok: true, user: { id: people[p.email] } }) : send({ ok: false, error: 'users_not_found' });
    if (method === 'chat.postMessage') return send({ ok: true, ts: '1.0' });
    send({ ok: false, error: 'unknown_method' });
  });
});
await new Promise((r) => slack.listen(0, r));
process.env.SLACK_API_URL = `http://localhost:${slack.address().port}`;

const { server } = await import('../server/index.js');
const { slackMessage } = await import('../server/slack.js');

let base;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  await new Promise((r) => slack.close(r));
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
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };
const posts = () => calls.filter((c) => c.method === 'chat.postMessage');
const lookups = (email) => calls.filter((c) => c.method === 'users.lookupByEmail' && c.p.email === email).length;

const ana = client(), ben = client(), cy = client(), dee = client();
let boardId, benId, deeId;

test('set up a workspace; the app says Slack is on', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = await ana('GET', '/api/me');
  const ws = me.data.workspaces[0];
  boardId = ws.boards[0].id;
  const inv = await ana('POST', `/api/workspaces/${ws.id}/invites`, {});
  await ben('POST', '/api/auth/signup', { name: 'Ben Mate', email: 'ben@example.com', password: 'longpassword', invite: inv.data.token });
  await cy('POST', '/api/auth/signup', { name: 'Cy Lee', email: 'cy@example.com', password: 'longpassword', invite: inv.data.token });
  await dee('POST', '/api/auth/signup', { name: 'Dee Ray', email: 'dee@example.com', password: 'longpassword', invite: inv.data.token });
  benId = (await ben('GET', '/api/me')).data.user.id;
  deeId = (await dee('GET', '/api/me')).data.user.id;
  assert.equal((await ana('GET', '/api/config')).data.slack, true);
  assert.equal((await ben('GET', '/api/me')).data.user.slack, true);
  assert.equal((await ana('GET', `/api/workspaces/${ws.id}/admin`)).data.slack, true);
});

test('giving someone a card sends them a Slack message with a link to the card', async () => {
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k1`, { title: 'Payroll <file> & totals', status: 'todo', assignee: benId });
  assert.ok(await until(() => posts().length === 1));
  const m = posts()[0];
  assert.equal(m.auth, 'Bearer xoxb-test-token');
  assert.equal(m.p.channel, 'U_BEN');
  assert.equal(m.p.text, 'Ana Owner gave you “Payroll <file> & totals”');
  const blocks = JSON.parse(m.p.blocks);
  assert.equal(blocks[0].text.text, 'Ana Owner gave you “Payroll &lt;file&gt; &amp; totals”');
  assert.match(blocks[1].elements[0].text, /^Team board · Taskboard$|· Taskboard$/);
  assert.equal(blocks[2].elements[0].url, `http://tb.test/b/${boardId}?card=k1`);
});

test('comments and @mentions reach Slack; the person who did it hears nothing', async () => {
  const before = posts().length;
  await ana('PUT', `/api/boards/${boardId}/docs/moves/m1`, { card: 'k1', kind: 'note', title: 'Payroll', comment: 'Can @cy check this?', at: new Date().toISOString() });
  assert.ok(await until(() => posts().length === before + 2));
  const to = posts().slice(before).map((c) => c.p.channel).sort();
  assert.deepEqual(to, ['U_BEN', 'U_CY']);
  assert.ok(!posts().some((c) => c.p.channel === 'U_ANA'));
});

test('someone without a Slack account is looked up once, then skipped', async () => {
  const before = posts().length;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k2`, { title: 'For Dee', status: 'todo', assignee: deeId });
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k3`, { title: 'Also for Dee', status: 'todo', assignee: deeId });
  assert.ok(await until(() => lookups('dee@example.com') >= 1));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(lookups('dee@example.com'), 1);
  assert.equal(posts().length, before);
  // The bell still has them.
  assert.equal((await dee('GET', '/api/notifications')).data.items.length, 2);
});

test('people can turn Slack messages off', async () => {
  assert.equal((await ben('PATCH', '/api/me', { slack: false })).status, 200);
  assert.equal((await ben('GET', '/api/me')).data.user.slack, false);
  const before = posts().length;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k4`, { title: 'Quiet', status: 'todo', assignee: benId });
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(posts().length, before);
  assert.equal((await ben('GET', '/api/notifications')).data.items[0].text, 'Ana Owner gave you “Quiet”');
  await ben('PATCH', '/api/me', { slack: true });
});

test('when Slack is busy, the message is sent again', async () => {
  busyOnce = true;
  const before = posts().length;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k5`, { title: 'Busy', status: 'todo', assignee: benId });
  assert.ok(await until(() => posts().length === before + 2));
  assert.equal(busyOnce, false);
});

test('the test button: sent, not found in Slack, or a broken token', async () => {
  assert.equal((await ben('POST', '/api/me/slack-test', {})).status, 200);
  assert.match(posts().at(-1).p.text, /^This is a test from Taskboard/);
  const n = lookups('dee@example.com');
  const r = await dee('POST', '/api/me/slack-test', {});
  assert.equal(r.status, 404);
  assert.match(r.data.error, /no Slack account with the email dee@example\.com/);
  assert.equal(lookups('dee@example.com'), n + 1); // looked up again, not from memory
  badToken = true;
  const bad = await cy('POST', '/api/me/slack-test', {});
  badToken = false;
  assert.equal(bad.status, 502);
  assert.match(bad.data.error, /token isn't valid/);
});

test('Slack text is escaped and the card button is optional', () => {
  const m = slackMessage({ text: 'a <b> & c', boardName: 'X', appName: 'TB' });
  assert.equal(m.text, 'a <b> & c');
  assert.equal(m.blocks[0].text.text, 'a &lt;b&gt; &amp; c');
  assert.equal(m.blocks.length, 2);
});

test('without a bot token, nothing goes to Slack', async () => {
  const saved = process.env.SLACK_BOT_TOKEN;
  process.env.SLACK_BOT_TOKEN = '';
  const before = calls.length;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/k6`, { title: 'Off', status: 'todo', assignee: benId });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(calls.length, before);
  assert.equal((await ben('POST', '/api/me/slack-test', {})).status, 503);
  assert.equal((await ana('GET', '/api/config')).data.slack, false);
  process.env.SLACK_BOT_TOKEN = saved;
});
