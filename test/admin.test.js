// View-only members, AI allowance, audit log, backups and sign-in with a work account.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { generateKeyPairSync, sign, createHash } from 'node:crypto';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

process.env.DB_FILE = ':memory:';
process.env.AI_MOCK = '1';
process.env.NODE_ENV = 'test';
process.env.BACKUP_DIR = mkdtempSync(join(tmpdir(), 'tb-bk-'));
process.env.BACKUP_KEEP = '2';
const { server, runBackup } = await import('../server/index.js');

/* a tiny OpenID Connect provider for the sign-in tests */
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const codes = new Map();
let nextEmail = 'sso.user@example.com';
let idp, idpBase, base;
const jwt = (claims) => {
  const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })).toString('base64url');
  const b = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${h}.${b}.${sign('sha256', Buffer.from(`${h}.${b}`), privateKey).toString('base64url')}`;
};
idp = http.createServer(async (req, res) => {
  const u = new URL(req.url, idpBase);
  if (u.pathname === '/.well-known/openid-configuration') {
    res.setHeader('content-type', 'application/json');
    return res.end(JSON.stringify({ issuer: idpBase, authorization_endpoint: idpBase + '/authorize', token_endpoint: idpBase + '/token', jwks_uri: idpBase + '/jwks' }));
  }
  if (u.pathname === '/jwks') return res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }] }));
  if (u.pathname === '/authorize') {
    const code = 'c' + Math.random().toString(36).slice(2);
    codes.set(code, { nonce: u.searchParams.get('nonce'), challenge: u.searchParams.get('code_challenge'), email: nextEmail });
    res.writeHead(302, { location: `${u.searchParams.get('redirect_uri')}?code=${code}&state=${u.searchParams.get('state')}` });
    return res.end();
  }
  if (u.pathname === '/token') {
    let body = '';
    for await (const c of req) body += c;
    const f = new URLSearchParams(body);
    const c = codes.get(f.get('code'));
    const pkceOk = c && createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') === c.challenge;
    if (!pkceOk || f.get('client_secret') !== 'secret') { res.writeHead(400); return res.end(JSON.stringify({ error: 'invalid_grant' })); }
    const now = Math.floor(Date.now() / 1000);
    return res.end(JSON.stringify({ id_token: jwt({ iss: idpBase, aud: 'taskboard', sub: 'sub-' + c.email, email: c.email, name: 'Sso User', nonce: c.nonce, iat: now, exp: now + 300 }) }));
  }
  res.writeHead(404); res.end();
});

before(async () => {
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  await new Promise((r) => idp.listen(0, r));
  idpBase = `http://localhost:${idp.address().port}`;
  Object.assign(process.env, { PUBLIC_URL: base, OIDC_ISSUER: idpBase, OIDC_CLIENT_ID: 'taskboard', OIDC_CLIENT_SECRET: 'secret', OIDC_DOMAINS: 'example.com', OIDC_LABEL: 'Microsoft' });
});
after(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  idp.closeAllConnections();
  await new Promise((r) => idp.close(r));
});

function client() {
  let cookie = '';
  const call = async (method, path, body, opts = {}) => {
    const res = await fetch(path.startsWith('http') ? path : base + path, { method, redirect: 'manual', headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, location: res.headers.get('location') };
  };
  return call;
}
// Walk the sign-in redirects: our start -> provider -> our callback.
async function ssoSignIn(call, query = '') {
  const a = await call('GET', '/api/auth/sso/start' + query);
  assert.equal(a.status, 302);
  const b = await fetch(a.location, { redirect: 'manual' });
  return call('GET', b.headers.get('location'));
}

const owner = client();
const viewer = client();
let ws, boardId;

test('owner sets up; config advertises work-account sign-in', async () => {
  await owner('POST', '/api/auth/signup', { name: 'Ana Owner', email: 'ana@example.com', password: 'longpassword' });
  const me = await owner('GET', '/api/me');
  ws = me.data.workspaces[0];
  boardId = ws.boards[0].id;
  const cfg = await client()('GET', '/api/config');
  assert.deepEqual(cfg.data.sso, { label: 'Microsoft' });
});

test('view-only members can read but not change anything', async () => {
  const inv = await owner('POST', `/api/workspaces/${ws.id}/invites`, { role: 'viewer' });
  assert.equal(inv.data.role, 'viewer');
  await viewer('POST', '/api/auth/signup', { name: 'Vera Viewer', email: 'vera@example.com', password: 'longpassword', invite: inv.data.token });
  assert.equal((await viewer('GET', `/api/boards/${boardId}`)).data.workspace.role, 'viewer');
  assert.equal((await viewer('GET', `/api/boards/${boardId}/docs`)).status, 200);
  assert.equal((await viewer('PUT', `/api/boards/${boardId}/docs/cards/x1`, { title: 'nope' })).status, 403);
  assert.equal((await viewer('PATCH', `/api/boards/${boardId}`, { name: 'nope' })).status, 403);
  assert.equal((await viewer('POST', `/api/workspaces/${ws.id}/boards`, { name: 'nope' })).status, 403);
  assert.equal((await viewer('POST', '/api/ai', { boardId, prompt: 'TASK: weekly\nx' })).status, 403);
  assert.equal((await viewer('GET', `/api/workspaces/${ws.id}/audit`)).status, 403);
  const vid = (await viewer('GET', '/api/me')).data.user.id;
  assert.equal((await owner('PATCH', `/api/workspaces/${ws.id}/members/${vid}`, { role: 'member' })).status, 200);
  assert.equal((await viewer('PUT', `/api/boards/${boardId}/docs/cards/x1`, { title: 'now allowed' })).status, 200);
});

test('monthly AI allowance per workspace', async () => {
  assert.equal((await owner('PATCH', `/api/workspaces/${ws.id}`, { aiLimit: 'lots' })).status, 400);
  assert.equal((await owner('PATCH', `/api/workspaces/${ws.id}`, { aiLimit: 2 })).status, 200);
  for (let i = 0; i < 2; i++) assert.equal((await owner('POST', '/api/ai', { boardId, prompt: 'TASK: weekly\nx' })).status, 200);
  const third = await owner('POST', '/api/ai', { boardId, prompt: 'TASK: weekly\nx' });
  assert.equal(third.status, 429);
  assert.match(third.data.error, /used its 2 AI requests/);
  const admin = await owner('GET', `/api/workspaces/${ws.id}/admin`);
  assert.equal(admin.data.ai.used, 2);
  assert.equal(admin.data.ai.limit, 2);
  assert.equal(admin.data.roles.owner, 1);
});

test('audit log records admin actions and exports as CSV', async () => {
  const log = await owner('GET', `/api/workspaces/${ws.id}/audit`);
  const actions = log.data.rows.map((r) => r.action);
  for (const a of ['Created the workspace', 'Created an invite link', 'Joined with an invite link', 'Changed a role', 'Changed workspace settings', 'AI allowance used up']) assert.ok(actions.includes(a), a);
  const csv = await owner('GET', `/api/workspaces/${ws.id}/audit?format=csv`);
  assert.equal(csv.status, 200);
  assert.match(csv.data, /^﻿?Time \(UTC\),Person,Action,Target,Details,IP address/);
  assert.match(csv.data, /"Vera Viewer"/);
});

test('backups are complete database copies and old ones are pruned', async () => {
  let file;
  for (let i = 0; i < 3; i++) { file = runBackup(); await new Promise((r) => setTimeout(r, 5)); }
  const copy = new DatabaseSync(file);
  assert.equal(copy.prepare('SELECT COUNT(*) n FROM users').get().n, 2);
  copy.close();
  assert.equal(readdirSync(process.env.BACKUP_DIR).length, 2);
});

test('work-account sign-in: invite-only, allowed domains, linking existing accounts', async () => {
  const stranger = client();
  const refused = await ssoSignIn(stranger);
  assert.match(decodeURIComponent(refused.location), /no account for sso\.user@example\.com yet/);
  nextEmail = 'someone@other.org';
  const wrongDomain = await ssoSignIn(stranger);
  assert.match(decodeURIComponent(wrongDomain.location), /Accounts from other\.org can't sign in here/);
  nextEmail = 'sso.user@example.com';
  const inv = await owner('POST', `/api/workspaces/${ws.id}/invites`, {});
  const joined = await ssoSignIn(stranger, `?invite=${inv.data.token}&next=/b/${boardId}`);
  assert.equal(joined.status, 302);
  assert.equal(joined.location, `/b/${boardId}`);
  const me = await stranger('GET', '/api/me');
  assert.equal(me.data.user.email, 'sso.user@example.com');
  assert.equal(me.data.workspaces[0].id, ws.id);
  const pw = await client()('POST', '/api/auth/login', { email: 'sso.user@example.com', password: '' });
  assert.equal(pw.status, 401, 'work-account users have no password to guess');
  nextEmail = 'ana@example.com';
  const ana = client();
  const linked = await ssoSignIn(ana);
  assert.equal(linked.location, '/');
  assert.equal((await ana('GET', '/api/me')).data.user.name, 'Ana Owner');
  const replay = await client()('GET', `/api/auth/sso/callback?code=x&state=not-a-real-state`);
  assert.match(decodeURIComponent(replay.location), /expired/);
});
