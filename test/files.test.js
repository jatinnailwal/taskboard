// Card attachments: upload, safe download, limits, permissions, delete, backups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const root = mkdtempSync(join(tmpdir(), 'tb-files-'));
process.env.DB_FILE = ':memory:';
process.env.NODE_ENV = 'test';
process.env.FILES_DIR = join(root, 'files');
process.env.BACKUP_DIR = join(root, 'backups');
process.env.MAX_FILE_MB = '1';
process.env.STORAGE_LIMIT_MB = '2';
const { server, runBackup } = await import('../server/index.js');
let base;
before(() => new Promise((r) => server.listen(0, () => { base = `http://localhost:${server.address().port}`; r(); })));
after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  call.upload = (boardId, cardId, name, bytes, headers = {}) => fetch(`${base}/api/boards/${boardId}/cards/${cardId}/files`, {
    method: 'POST',
    headers: { cookie, 'x-requested-with': 'taskboard', 'x-file-name': encodeURIComponent(name), 'content-type': 'application/octet-stream', ...headers },
    body: bytes,
    duplex: 'half',
  }).then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  call.get = (path) => fetch(base + path, { headers: { cookie } });
  return call;
}

const ana = client();
const vera = client();
const other = client();
let ws, boardId, fileId;
const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('set up: owner, a view-only teammate, and someone from another workspace', async () => {
  await ana('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  ws = (await ana('GET', '/api/me')).data.workspaces[0];
  boardId = ws.boards[0].id;
  await ana('PUT', `/api/boards/${boardId}/docs/cards/c1`, { title: 'Contract', status: 'todo' });
  const inv = await ana('POST', `/api/workspaces/${ws.id}/invites`, { role: 'viewer' });
  await vera('POST', '/api/auth/signup', { name: 'Vera', email: 'vera@example.com', password: 'longpassword', invite: inv.data.token });
  process.env.SIGNUP = 'open';
  await other('POST', '/api/auth/signup', { name: 'Olly', email: 'olly@example.com', password: 'longpassword' });
  process.env.SIGNUP = '';
});

test('attach a file: it shows on the card with a history entry', async () => {
  const r = await ana.upload(boardId, 'c1', 'Signed contract (final).pdf', Buffer.from('%PDF-1.4 test'));
  assert.equal(r.status, 201);
  fileId = r.data.file.id;
  assert.equal(r.data.file.name, 'Signed contract (final).pdf');
  const docs = (await ana('GET', `/api/boards/${boardId}/docs`)).data;
  const card = docs.cards.find((c) => c.id === 'c1').data;
  assert.equal(card.files.length, 1);
  assert.equal(card.files[0].size, 13);
  assert.ok(docs.moves.some((m) => m.data.changes === 'Attached Signed contract (final).pdf'));
  const img = await ana.upload(boardId, 'c1', 'screen shot.png', png);
  assert.equal(img.status, 201);
  assert.equal(img.data.file.img, true);
});

test('the same name again is a new version; removing the newest brings the one before back', async () => {
  await ana('PUT', `/api/boards/${boardId}/docs/cards/v1`, { title: 'Workbook', status: 'todo' });
  const one = await ana.upload(boardId, 'v1', 'Flights.xlsx', Buffer.from('first'));
  const two = await ana.upload(boardId, 'v1', 'Flights.xlsx', Buffer.from('second'));
  assert.equal(two.data.file.v, 2);
  const files = async () => (await ana('GET', `/api/boards/${boardId}/docs`)).data.cards.find((c) => c.id === 'v1').data.files;
  let list = await files();
  assert.deepEqual(list.map((f) => [f.id, !!f.old]), [[one.data.file.id, true], [two.data.file.id, false]]);
  const docs = (await ana('GET', `/api/boards/${boardId}/docs`)).data;
  assert.ok(docs.moves.some((m) => m.data.changes === 'Attached version 2 of Flights.xlsx'));
  // The older version can still be downloaded.
  assert.equal(await (await ana.get(`/api/files/${one.data.file.id}`)).text(), 'first');
  assert.equal((await ana('DELETE', `/api/files/${two.data.file.id}`)).status, 200);
  list = await files();
  assert.deepEqual(list.map((f) => [f.id, !!f.old]), [[one.data.file.id, false]]);
});

test('downloads are safe: pages download instead of opening, pictures and PDFs can preview', async () => {
  const page = await ana.upload(boardId, 'c1', 'notes.html', Buffer.from('<script>alert(1)</script>'));
  const res = await ana.get(`/api/files/${page.data.file.id}?inline=1`);
  assert.equal(res.headers.get('content-type'), 'application/octet-stream');
  assert.match(res.headers.get('content-disposition'), /^attachment/);
  assert.match(res.headers.get('content-security-policy'), /sandbox/);
  const pdf = await ana.get(`/api/files/${fileId}?inline=1`);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.match(pdf.headers.get('content-disposition'), /^inline; filename="Signed contract \(final\)\.pdf"/);
  assert.equal(await pdf.text(), '%PDF-1.4 test');
  const plain = await ana.get(`/api/files/${fileId}`);
  assert.match(plain.headers.get('content-disposition'), /^attachment/);
});

test('names are cleaned; programs, empty and oversized files are refused', async () => {
  const odd = await ana.upload(boardId, 'c1', '../../etc/pass<wd>.txt', Buffer.from('x'));
  assert.equal(odd.data.file.name, 'etcpasswd.txt');
  const arabic = await ana.upload(boardId, 'c1', 'تقرير الربع.xlsx', Buffer.from('x'));
  assert.equal(arabic.data.file.name, 'تقرير الربع.xlsx');
  assert.match((await ana.get(`/api/files/${arabic.data.file.id}`)).headers.get('content-disposition'), /filename\*=UTF-8''%D8%AA/);
  const exe = await ana.upload(boardId, 'c1', 'setup.EXE', Buffer.from('MZ'));
  assert.equal(exe.status, 400);
  assert.match(exe.data.error, /\.EXE/);
  assert.equal((await ana.upload(boardId, 'c1', 'empty.txt', Buffer.alloc(0))).status, 400);
  const big = await ana.upload(boardId, 'c1', 'big.zip', Buffer.alloc(1048576 + 10));
  assert.equal(big.status, 413);
  assert.match(big.data.error, /up to 1 MB/);
  assert.equal((await ana.upload(boardId, 'nope', 'a.txt', Buffer.from('x'))).status, 404);
  const noHeader = await fetch(`${base}/api/boards/${boardId}/cards/c1/files`, { method: 'POST', headers: { cookie: '', 'x-file-name': 'a.txt' }, body: 'x' });
  assert.equal(noHeader.status, 403);
});

test('workspace storage limit', async () => {
  await ana.upload(boardId, 'c1', 'a.bin', Buffer.alloc(900_000, 1));
  await ana.upload(boardId, 'c1', 'b.bin', Buffer.alloc(900_000, 2));
  const third = await ana.upload(boardId, 'c1', 'c.bin', Buffer.alloc(900_000, 3));
  assert.equal(third.status, 413);
  assert.match(third.data.error, /used its 2 MB/);
  const admin = await ana('GET', `/api/workspaces/${ws.id}/admin`);
  assert.ok(admin.data.storage.used >= 1_800_000);
  // An upload that doesn't say its size up front (sent in pieces) is still held to the limit, and isn't kept.
  const bytes = Buffer.alloc(900_000, 4);
  const piecemeal = await ana.upload(boardId, 'c1', 'd.bin', new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }), {});
  assert.equal(piecemeal.status, 413);
  const sha = (await import('node:crypto')).createHash('sha256').update(bytes).digest('hex');
  assert.equal(existsSync(join(root, 'files', sha.slice(0, 2), sha)), false);
});

test('viewers can download but not attach or remove; other workspaces see nothing', async () => {
  assert.equal((await vera.get(`/api/files/${fileId}`)).status, 200);
  assert.equal((await vera.upload(boardId, 'c1', 'v.txt', Buffer.from('x'))).status, 403);
  assert.equal((await vera('DELETE', `/api/files/${fileId}`, {})).status, 403);
  assert.equal((await other.get(`/api/files/${fileId}`)).status, 404);
  assert.equal((await other.upload(boardId, 'c1', 'o.txt', Buffer.from('x'))).status, 404);
  assert.equal((await client().get(`/api/files/${fileId}`)).status, 401);
});

test('backups include attachments', () => {
  runBackup();
  const files = readdirSync(join(root, 'backups', 'files'));
  assert.ok(files.length >= 1);
});

test('removing a file, and deleting a card, clean up storage; shared content is kept while used', async () => {
  const dup = await ana.upload(boardId, 'c1', 'copy.pdf', Buffer.from('%PDF-1.4 test'));
  assert.equal((await ana('DELETE', `/api/files/${fileId}`, {})).status, 200);
  assert.equal((await ana.get(`/api/files/${fileId}`)).status, 404);
  assert.equal((await (await ana.get(`/api/files/${dup.data.file.id}`)).text()), '%PDF-1.4 test', 'same content attached twice survives one removal');
  const card = (await ana('GET', `/api/boards/${boardId}/docs`)).data.cards.find((c) => c.id === 'c1').data;
  assert.ok(!card.files.some((f) => f.id === fileId));
  const shard = (await import('node:crypto')).createHash('sha256').update('%PDF-1.4 test').digest('hex');
  await ana('DELETE', `/api/boards/${boardId}/docs/cards/c1`, {});
  assert.equal((await ana.get(`/api/files/${dup.data.file.id}`)).status, 404);
  assert.equal(existsSync(join(root, 'files', shard.slice(0, 2), shard)), false);
});

test('a backup folder drops a deleted file once no kept backup lists it', () => {
  const sha = createHash('sha256').update('%PDF-1.4 test').digest('hex');
  const kept = join(root, 'backups', 'files', sha.slice(0, 2), sha);
  assert.equal(existsSync(kept), true, 'an earlier backup still lists it, so it is kept');
  process.env.BACKUP_KEEP = '1';
  try { runBackup(); } finally { delete process.env.BACKUP_KEEP; }
  assert.equal(existsSync(kept), false, 'the only backup left does not list it');
  // Files still in use stay in the backup folder.
  assert.ok(readdirSync(join(root, 'backups', 'files')).length >= 1);
});

test('restoring with Replace removes files no card links to any more', async () => {
  const nb = await ana('POST', `/api/workspaces/${ws.id}/boards`, { name: 'Restore test' });
  const bid = nb.data.id;
  await ana('PUT', `/api/boards/${bid}/docs/cards/r1`, { title: 'Old card', status: 'todo' });
  const up = await ana.upload(bid, 'r1', 'old notes.txt', Buffer.from('only on the old card'));
  assert.equal(up.status, 201);
  const sha = createHash('sha256').update('only on the old card').digest('hex');
  assert.equal(existsSync(join(root, 'files', sha.slice(0, 2), sha)), true);
  const r = await ana('POST', `/api/boards/${bid}/import`, { replace: true, docs: { cards: [{ id: 'r2', data: { title: 'New card', status: 'todo' } }] } });
  assert.equal(r.status, 200);
  assert.equal((await ana.get(`/api/files/${up.data.file.id}`)).status, 404);
  assert.equal(existsSync(join(root, 'files', sha.slice(0, 2), sha)), false);
});
