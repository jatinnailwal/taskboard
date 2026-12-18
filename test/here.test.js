// Who's here (people with the board open, and the card each has open) and replies to comments.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_FILE = ':memory:';
process.env.EMAIL_PROVIDER = 'log';
process.env.NODE_ENV = 'test';
process.env.AI_MOCK = '1';
process.env.HERE_DELAY_MS = '20';
const { server } = await import('../server/index.js');

let base;
before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(async () => {
  for (const s of open) s.close();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
});

function client() {
  let cookie = '';
  const c = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  c.cookie = () => cookie;
  return c;
}
const until = async (check) => { for (let i = 0; i < 100; i++) { const v = check(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } return null; };

// An open board page: its live connection, the events it got, and its connection id.
const open = [];
async function page(c, boardId) {
  const ctl = new AbortController();
  const res = await fetch(`${base}/api/boards/${boardId}/stream`, { headers: { cookie: c.cookie() }, signal: ctl.signal });
  const events = [];
  (async () => {
    const dec = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          if (block.startsWith('data: ')) events.push(JSON.parse(block.slice(6)));
        }
      }
    } catch { /* closed */ }
  })();
  const p = { events, close: () => ctl.abort(), here: () => [...events].reverse().find((e) => e.op === 'here') };
  open.push(p);
  p.sid = (await until(() => events.find((e) => e.op === 'hello'))).sid;
  return p;
}

const ana = client(), ben = client(), cy = client();
let boardId, ids = {};

test('everyone on the board sees who has it open, and which card', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = (await ana('GET', '/api/me')).data;
  const wsId = me.workspaces[0].id;
  boardId = me.workspaces[0].boards[0].id;
  ids.ana = me.user.id;
  for (const [c, name, email, role] of [[ben, 'Ben Mate', 'ben@example.com', 'member'], [cy, 'Cy Viewer', 'cy@example.com', 'viewer']]) {
    const inv = await ana('POST', `/api/workspaces/${wsId}/invites`, { role });
    await c('POST', '/api/auth/signup', { name, email, password: 'longpassword', invite: inv.data.token });
    ids[name.split(' ')[0].toLowerCase()] = (await c('GET', '/api/me')).data.user.id;
  }

  const a = await page(ana, boardId);
  assert.ok(await until(() => { const h = a.here(); return h && h.people.length === 1; }));
  const b = await page(ben, boardId);
  const two = await until(() => { const h = a.here(); return h && h.people.length === 2 && h; });
  assert.ok(two, 'Ana is told when Ben opens the board');
  assert.deepEqual(two.people.map((p) => p.id).sort(), [ids.ana, ids.ben].sort());

  // Ben opens a card: Ana's page hears which one.
  assert.deepEqual((await ben('POST', `/api/boards/${boardId}/here`, { sid: b.sid, card: 'c1' })).data, { ok: true });
  assert.ok(await until(() => { const h = a.here(); return h && h.people.some((p) => p.id === ids.ben && p.card === 'c1'); }));
  // View-only people show up too.
  const c = await page(cy, boardId);
  assert.equal((await cy('POST', `/api/boards/${boardId}/here`, { sid: c.sid, card: 'c1' })).data.ok, true);
  assert.ok(await until(() => { const h = a.here(); return h && h.people.some((p) => p.id === ids.cy && p.card === 'c1'); }));

  // Someone else's connection id does nothing; bad card ids are refused.
  assert.deepEqual((await ana('POST', `/api/boards/${boardId}/here`, { sid: b.sid, card: 'zz' })).data, { ok: false });
  assert.equal((await ana('POST', `/api/boards/${boardId}/here`, { sid: a.sid, card: '../x' })).status, 400);

  // Ben closes the card, then the board.
  await ben('POST', `/api/boards/${boardId}/here`, { sid: b.sid, card: '' });
  assert.ok(await until(() => { const h = a.here(); return h && h.people.some((p) => p.id === ids.ben && p.card === ''); }));
  b.close();
  assert.ok(await until(() => { const h = a.here(); return h && !h.people.some((p) => p.id === ids.ben); }), 'Ben leaves the list when his page closes');
  c.close();
});

test('people outside the workspace cannot see or say who is here', async () => {
  process.env.SIGNUP = 'open';
  const out = client();
  await out('POST', '/api/auth/signup', { name: 'Zed Out', email: 'zed@example.com', password: 'longpassword' });
  process.env.SIGNUP = '';
  assert.equal((await out('POST', `/api/boards/${boardId}/here`, { sid: 'x', card: '' })).status, 404);
  const res = await fetch(`${base}/api/boards/${boardId}/stream`, { headers: { cookie: out.cookie() } });
  assert.equal(res.status, 404);
});

test('a reply tells the comment writer and earlier repliers, not the replier', async () => {
  const at = () => new Date().toISOString();
  await ana('PUT', `/api/boards/${boardId}/docs/cards/c1`, { title: 'Draft the budget', status: 'doing' });
  await ana('PUT', `/api/boards/${boardId}/docs/cards/c2`, { title: 'Other card', status: 'todo' });
  await ana('PUT', `/api/boards/${boardId}/docs/moves/m1`, { card: 'c1', title: 'Draft the budget', kind: 'note', comment: 'Which numbers do we use?', at: at() });
  const bell = async (c) => (await c('GET', '/api/notifications')).data.items;
  const anaBefore = (await bell(ana)).length;

  await ben('PUT', `/api/boards/${boardId}/docs/moves/r1`, { card: 'c1', title: 'Draft the budget', kind: 'note', comment: 'Last year plus 5%', re: 'm1', at: at() });
  let items = await bell(ana);
  assert.equal(items.length, anaBefore + 1);
  assert.equal(items[0].kind, 'reply');
  assert.equal(items[0].text, 'Ben Mate replied to your comment on “Draft the budget”: Last year plus 5%');
  assert.equal((await bell(ben)).filter((n) => n.kind === 'reply').length, 0, 'not told about their own reply');

  // Ana replies in the thread: Ben (an earlier replier) hears; Ana doesn't.
  await ana('PUT', `/api/boards/${boardId}/docs/moves/r2`, { card: 'c1', title: 'Draft the budget', kind: 'note', comment: 'Agreed', re: 'm1', at: at() });
  const benItems = await bell(ben);
  assert.equal(benItems[0].text, 'Ana Owner replied to a comment you replied to on “Draft the budget”: Agreed');
  assert.equal((await bell(ana)).length, anaBefore + 1);

  // A reply that points at a comment on another card tells nobody about a thread.
  const n = (await bell(ana)).length;
  await ben('PUT', `/api/boards/${boardId}/docs/moves/r3`, { card: 'c2', title: 'Other card', kind: 'note', comment: 'Wrong place', re: 'm1', at: at() });
  assert.equal((await bell(ana)).length, n);
  assert.equal((await cy('PUT', `/api/boards/${boardId}/docs/moves/r4`, { card: 'c1', kind: 'note', comment: 'hi', re: 'm1', at: at() })).status, 403, 'view-only people cannot reply');
});
