// The shared plumbing: events, the delivery queue, health and status checks, security headers, search, signed-in devices.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.WEBHOOK_ALLOW_HTTP = '1';
process.env.PUBLIC_URL = 'http://tb.test';
process.env.STATUS_TOKEN = 'status-token-for-tests-1234';
const { server, queue, ftsQuery, deviceName } = await import('../server/index.js');
const { on, emit } = await import('../server/events.js');
const { makeQueue, MAX_TRIES } = await import('../server/queue.js');
const { openDb } = await import('../server/db.js');

// A webhook receiver that can be told to fail.
let hookFails = 0;
const got = [];
const ids = []; // webhook-id of every attempt, failed ones too
const hookServer = http.createServer((req, res) => {
  let b = '';
  req.on('data', (c) => (b += c));
  req.on('end', () => {
    ids.push(req.headers['webhook-id']);
    if (hookFails > 0) { hookFails--; res.statusCode = 500; return res.end('down'); }
    got.push(JSON.parse(b)); res.end('ok');
  });
});

let base, hookBase;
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

function client(ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36') {
  let cookie = '';
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'user-agent': ua, cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null), headers: res.headers };
  };
}
const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 20)); } return false; };

test('events: listeners run in order, and one that fails does not stop the others', async () => {
  const seen = [];
  const errors = console.error;
  console.error = () => {};
  const offs = [
    on('test.thing', (p) => seen.push('a' + p.n)),
    on('test.thing', () => { throw new Error('boom'); }),
    on('test.thing', async () => { throw new Error('later'); }),
    on('test.thing', (p) => seen.push('b' + p.n)),
  ];
  emit('test.thing', { n: 1 });
  await new Promise((r) => setTimeout(r, 10));
  console.error = errors;
  assert.deepEqual(seen, ['a1', 'b1']);
  offs.forEach((off) => off());
  emit('test.thing', { n: 2 });
  assert.deepEqual(seen, ['a1', 'b1']);
});

test('queue: sends at once, tries again with growing waits, gives up after the last try, and survives a restart', async () => {
  const db = openDb(':memory:');
  const q1 = makeQueue(db);
  let fails = 2, sent = [];
  q1.handle('x', async (p) => { if (fails-- > 0) throw new Error('not now'); sent.push(p.n); });
  q1.add('x', { n: 1 });
  await new Promise((r) => setTimeout(r, 10));
  let job = db.prepare('SELECT * FROM jobs').get();
  assert.equal(job.tries, 1);
  assert.equal(job.last_error, 'not now');
  await q1.tick(Date.now());           // not due yet: waits 30 seconds after the first failure
  assert.equal(db.prepare('SELECT tries FROM jobs').get().tries, 1);
  await q1.tick(Date.now() + 31_000);  // second try fails; next wait is 60 seconds
  job = db.prepare('SELECT * FROM jobs').get();
  assert.equal(job.tries, 2);
  assert.ok(job.next_at - Date.now() > 55_000);
  // A "restart": a new queue on the same database picks the message up.
  const q2 = makeQueue(db);
  q2.handle('x', async (p) => { sent.push(p.n); });
  await q2.tick(Date.now() + 120_000);
  assert.deepEqual(sent, [1]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM jobs').get().n, 0);

  const errors = console.error;
  console.error = () => {};
  q2.handle('y', async () => { throw new Error('always'); });
  q2.add('y', {});
  await new Promise((r) => setTimeout(r, 10)); // the first try, started by add()
  for (let i = 1; i < MAX_TRIES; i++) await q2.tick(Date.now() + 10 * 3600_000);
  assert.deepEqual(q2.counts(), { waiting: 0, failed: 1, oldestWaiting: null });
  q2.handle('z', async () => { throw Object.assign(new Error('bad address'), { permanent: true }); });
  q2.add('z', {});
  await new Promise((r) => setTimeout(r, 10));
  console.error = errors;
  assert.equal(db.prepare("SELECT status FROM jobs WHERE kind='z'").get().status, 'failed');
  assert.equal(db.prepare("SELECT tries FROM jobs WHERE kind='z'").get().tries, 1);
});

const ana = client();
let wsId, boardId;

test('a webhook that is down gets the message later', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = await ana('GET', '/api/me');
  wsId = me.data.workspaces[0].id;
  boardId = me.data.workspaces[0].boards[0].id;
  assert.equal((await ana('POST', `/api/boards/${boardId}/hooks`, { url: hookBase + '/h' })).status, 200);
  hookFails = 1;
  const warn = console.log;
  await ana('PUT', `/api/boards/${boardId}/docs/moves/w1`, { card: 'c1', kind: 'created', title: 'Launch plan', to: 'todo', at: new Date().toISOString() });
  let hooks = [];
  for (let i = 0; i < 100 && !(hooks[0] && hooks[0].last); i++) { hooks = (await ana('GET', `/api/boards/${boardId}/integrations`)).data.hooks; await new Promise((r) => setTimeout(r, 20)); }
  console.log = warn;
  assert.equal(hooks[0].last, 'Webhook answered 500');
  assert.equal(queue.counts().waiting, 1);
  await queue.tick(Date.now() + 31_000);
  assert.equal(got.length, 1);
  assert.match(got[0].text, /added “Launch plan”/);
  assert.equal(ids.length, 2);
  assert.ok(ids[0] && ids[0] === ids[1], 'a message sent again keeps its webhook-id, so the receiver can drop repeats');
  assert.equal(queue.counts().waiting, 0);
  assert.equal((await ana('GET', `/api/boards/${boardId}/integrations`)).data.hooks[0].last, 'ok');
  // A connection removed while its message waits: the message is dropped, not sent.
  hookFails = 1;
  await ana('PUT', `/api/boards/${boardId}/docs/moves/w2`, { card: 'c1', kind: 'created', title: 'Second', to: 'todo', at: new Date().toISOString() });
  assert.ok(await until(() => queue.counts().waiting === 1));
  await ana('DELETE', `/api/boards/${boardId}/hooks/${hooks[0].id}`);
  await queue.tick(Date.now() + 31_000);
  assert.equal(got.length, 1);
  assert.equal(queue.counts().waiting, 0);
});

test('health, readiness and status for monitoring tools', async () => {
  assert.equal((await fetch(base + '/healthz')).status, 200);
  assert.deepEqual(await (await fetch(base + '/readyz')).json(), { ok: true });
  assert.equal((await fetch(base + '/api/status')).status, 404);
  assert.equal((await fetch(base + '/api/status', { headers: { authorization: 'Bearer wrong-token-wrong-token-12' } })).status, 404);
  const s = await (await fetch(base + '/api/status', { headers: { authorization: 'Bearer status-token-for-tests-1234' } })).json();
  assert.equal(s.ok, true);
  assert.equal(s.counts.users, 1);
  assert.deepEqual(Object.keys(s.queue), ['waiting', 'failed', 'oldestWaitingSeconds']);
  assert.equal(typeof s.version, 'string');
});

test('every response has a request reference and security headers; pages have a content security policy', async () => {
  const r = await fetch(base + '/api/config');
  assert.match(r.headers.get('x-request-id'), /^[0-9a-f]{12}$/);
  assert.equal(r.headers.get('x-frame-options'), 'DENY');
  assert.match(r.headers.get('permissions-policy'), /camera=\(\)/);
  assert.equal(r.headers.get('strict-transport-security'), null);
  assert.equal((await fetch(base + '/api/config', { headers: { 'x-request-id': 'from-the-proxy-1' } })).headers.get('x-request-id'), 'from-the-proxy-1');
  assert.match((await fetch(base + '/api/config', { headers: { 'x-request-id': 'bad id!' } })).headers.get('x-request-id'), /^[0-9a-f]{12}$/);
  const page = await fetch(base + '/');
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /connect-src 'self'/);
  assert.equal((await fetch(base + '/', { headers: { 'x-forwarded-proto': 'https' } })).headers.get('strict-transport-security'), 'max-age=15552000');
});

test('search finds cards and comments on your boards only, best matches first, with filters', async () => {
  const put = (id, data) => ana('PUT', `/api/boards/${boardId}/docs/cards/${id}`, data);
  await put('s1', { title: 'Renew the office lease', status: 'todo', priority: 'P1', note: 'Landlord wants an answer' });
  await put('s2', { title: 'Budget review', status: 'doing', note: 'Includes the lease costs', checklist: [{ t: 'Ask the café supplier', d: false }] });
  await put('s3', { title: 'Old lease papers', status: 'done' });
  await put('s4', { title: 'Card to delete', status: 'todo', note: 'lease' });
  await ana('PUT', `/api/boards/${boardId}/docs/moves/sm1`, { card: 's2', kind: 'note', comment: 'The Landlord called back', at: new Date().toISOString() });
  await ana('DELETE', `/api/boards/${boardId}/docs/cards/s4`);

  const s = async (qs) => (await ana('GET', '/api/search?' + qs)).data.items;
  const lease = await s('q=lease');
  // Matches in titles come first, then the one in a note; the deleted card is gone.
  assert.deepEqual(lease.slice(0, 2).map((x) => x.id).sort(), ['s1', 's3']);
  assert.deepEqual(lease.map((x) => x.id).slice(2), ['s2']);
  assert.equal(lease[2].snippet, 'Includes the \u0001lease\u0002 costs Ask the café supplier');
  assert.deepEqual((await s('q=lea')).map((x) => x.id).sort(), ['s1', 's2', 's3']); // the start of a word works
  assert.deepEqual((await s('q=cafe')).map((x) => x.id), ['s2']); // accents don't matter, checklists count
  const landlord = await s('q=landlord');
  assert.deepEqual(landlord.map((x) => [x.id, x.match]).sort(), [['s1', 'card'], ['s2', 'comment']]);
  assert.deepEqual((await s('q=lease&status=open')).map((x) => x.id), ['s1', 's2']);
  assert.deepEqual((await s('q=lease&priority=P1')).map((x) => x.id), ['s1']);
  assert.deepEqual((await s('q=lease&board=nope')), []);
  assert.deepEqual((await s('q=')), []);
  // Search syntax in what people type is treated as plain words.
  for (const odd of ['"lease', 'lease OR budget', 'NEAR(lease)', '-lease', 'lease*', 'a:b']) assert.equal((await ana('GET', '/api/search?q=' + encodeURIComponent(odd))).status, 200, odd);
  assert.equal(ftsQuery('Renew the "office" lea'), '"renew" "the" "office" "lea"*');

  // Someone in another workspace finds nothing here.
  process.env.SIGNUP = 'open';
  const other = client();
  await other('POST', '/api/auth/signup', { name: 'Zed Other', email: 'zed@example.com', password: 'longpassword' });
  process.env.SIGNUP = '';
  assert.deepEqual((await other('GET', '/api/search?q=lease')).data.items, []);
  assert.deepEqual((await other('GET', `/api/search?q=lease&board=${boardId}`)).data.items, []);
});

test('signed-in devices: see them, sign one out, or all the others', async () => {
  const phone = client('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1');
  const laptop = client('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Firefox/133.0');
  await phone('POST', '/api/auth/login', { email: 'ana@example.com', password: 'longpassword' });
  await laptop('POST', '/api/auth/login', { email: 'ana@example.com', password: 'longpassword' });
  const list = (await ana('GET', '/api/me/sessions')).data.items;
  assert.equal(list.length, 3);
  assert.deepEqual(list.filter((d) => d.current).map((d) => d.device), ['Chrome on Windows']);
  assert.deepEqual(list.map((d) => d.device).sort(), ['Chrome on Windows', 'Firefox on Mac', 'Safari on iPhone or iPad']);
  const mine = list.find((d) => d.current);
  assert.equal((await ana('DELETE', `/api/me/sessions/${mine.id}`)).status, 404); // not this one: use Sign out
  // Someone else can't sign out Ana's devices.
  const zed = client();
  await zed('POST', '/api/auth/login', { email: 'zed@example.com', password: 'longpassword' });
  const phoneId = list.find((d) => d.device.startsWith('Safari')).id;
  assert.equal((await zed('DELETE', `/api/me/sessions/${phoneId}`)).status, 404);
  assert.equal((await phone('GET', '/api/me')).status, 200);
  assert.equal((await ana('DELETE', `/api/me/sessions/${phoneId}`)).status, 200);
  assert.equal((await phone('GET', '/api/me')).status, 401);
  assert.equal((await laptop('GET', '/api/me')).status, 200);
  assert.deepEqual((await ana('DELETE', '/api/me/sessions')).data, { ok: true, count: 1 });
  assert.equal((await laptop('GET', '/api/me')).status, 401);
  assert.equal((await ana('GET', '/api/me')).status, 200);
  assert.equal(deviceName(''), 'Unknown device');
  assert.equal(deviceName('Mozilla/5.0 (Linux; Android 15) Chrome/131.0 Mobile Safari/537.36'), 'Chrome on Android');
  assert.equal(deviceName('Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36 Edg/131.0'), 'Edge on Windows');
});

test('a signed-out device loses its live updates', async () => {
  const tab = client();
  await tab('POST', '/api/auth/login', { email: 'ana@example.com', password: 'longpassword' });
  const cookie = await (async () => { const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'ana@example.com', password: 'longpassword' }) }); return r.headers.get('set-cookie').split(';')[0]; })();
  const ctl = new AbortController();
  const res = await fetch(`${base}/api/boards/${boardId}/stream`, { headers: { cookie }, signal: ctl.signal });
  const reader = res.body.getReader();
  let text = '';
  const reading = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; text += new TextDecoder().decode(value); } })();
  await until(() => text.includes('connected'));
  const id = (await ana('GET', '/api/me/sessions')).data.items.find((d) => !d.current && d.seen >= Date.now() - 60_000 && true);
  await ana('DELETE', '/api/me/sessions');
  await Promise.race([reading, new Promise((r) => setTimeout(r, 2000))]);
  ctl.abort();
  assert.ok(id);
  assert.match(text, /"op":"removed"/);
});
