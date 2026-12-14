// Taskboard server: plain Node, no dependencies.
// Serves the web app from /public and a JSON API under /api.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, tx } from './db.js';
import {
  COOKIE, newId, token, sha256, hashPassword, checkPassword, createSession, sessionUser,
  endSession, sessionCookie, readCookie, limiter,
} from './auth.js';
import { aiEnabled, askJson } from './ai.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const APP_NAME = process.env.APP_NAME || 'Taskboard';
// open: anyone can sign up and gets their own workspace. invite: only the very first account, then invite links.
const signupMode = () => (process.env.SIGNUP === 'open' ? 'open' : 'invite');
const db = openDb(process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db'));

const COLS = new Set(['cards', 'moves', 'ideas', 'meta']);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DOC = { ideas: 1_500_000, default: 200_000 };
const ROLES = { owner: 3, admin: 2, member: 1 };

export const TEMPLATES = {
  team: [
    { k: 'planning', n: 'Planning', s: 'Planning', c: '#1f5fd6' },
    { k: 'delivery', n: 'Delivery', s: 'Delivery', c: '#0f8a7e' },
    { k: 'ops', n: 'Operations', s: 'Ops', c: '#c25e00' },
    { k: 'people', n: 'People', s: 'People', c: '#6a4bc4' },
    { k: 'admin', n: 'Admin', s: 'Admin', c: '#64748b' },
  ],
  personal: [
    { k: 'work', n: 'Work', s: 'Work', c: '#1f5fd6' },
    { k: 'personal', n: 'Personal', s: 'Personal', c: '#0f8a7e' },
    { k: 'learning', n: 'Learning', s: 'Learning', c: '#c25e00' },
    { k: 'home', n: 'Home', s: 'Home', c: '#6a4bc4' },
    { k: 'admin', n: 'Admin', s: 'Admin', c: '#64748b' },
  ],
};

/* ---------- helpers ---------- */
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

function send(res, status, body, headers = {}) {
  const json = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(json);
}

async function readBody(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) fail(413, 'That is too large to save.');
    chunks.push(c);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'The request was not valid JSON.'); }
}

const str = (v, max, name) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) fail(400, `${name} is required.`);
  if (s.length > max) fail(400, `${name} is too long.`);
  return s;
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

function cleanAreas(list) {
  if (!Array.isArray(list) || !list.length || list.length > 12) fail(400, 'A board needs between 1 and 12 areas.');
  const seen = new Set();
  return list.map((a) => {
    const n = str(a && a.n, 40, 'Area name');
    let k = typeof a.k === 'string' && /^[a-z0-9-]{1,24}$/.test(a.k) ? a.k
      : n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'area';
    while (seen.has(k)) k = (k + '-x').slice(-24);
    seen.add(k);
    const c = typeof a.c === 'string' && /^#[0-9a-fA-F]{6}$/.test(a.c) ? a.c : '#64748b';
    const s = (typeof a.s === 'string' && a.s.trim() ? a.s.trim() : n).slice(0, 20);
    return { k, n, s, c };
  });
}

const secureReq = (req) => process.env.COOKIE_SECURE === '1' || req.headers['x-forwarded-proto'] === 'https';
const ipOf = (req) => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
const loginLimit = limiter(20, 15 * 60_000);
const aiLimit = limiter(60, 60 * 60_000);

/* ---------- data access ---------- */
const q = {
  userByEmail: db.prepare('SELECT * FROM users WHERE email=?'),
  member: db.prepare('SELECT role FROM members WHERE workspace_id=? AND user_id=?'),
  board: db.prepare('SELECT * FROM boards WHERE id=? AND archived=0'),
  docs: db.prepare('SELECT col,id,data FROM docs WHERE board_id=?'),
  doc: db.prepare('SELECT data FROM docs WHERE board_id=? AND col=? AND id=?'),
  putDoc: db.prepare(`INSERT INTO docs(board_id,col,id,data,updated_at,updated_by) VALUES(?,?,?,?,?,?)
    ON CONFLICT(board_id,col,id) DO UPDATE SET data=excluded.data,updated_at=excluded.updated_at,updated_by=excluded.updated_by`),
  delDoc: db.prepare('DELETE FROM docs WHERE board_id=? AND col=? AND id=?'),
};

function roleIn(wsId, userId) {
  const r = q.member.get(wsId, userId);
  return r ? r.role : null;
}
function needRole(wsId, user, min = 'member') {
  const role = roleIn(wsId, user.id);
  if (!role) fail(404, 'Not found.');
  if (ROLES[role] < ROLES[min]) fail(403, 'Only workspace admins can do that.');
  return role;
}
function boardFor(id, user) {
  const b = q.board.get(id);
  if (!b) fail(404, 'Not found.');
  const role = needRole(b.workspace_id, user);
  return { ...b, areas: JSON.parse(b.areas), role };
}
const boardOut = (b) => ({ id: b.id, name: b.name, areas: typeof b.areas === 'string' ? JSON.parse(b.areas) : b.areas, workspaceId: b.workspace_id });

function membersOf(wsId) {
  return db.prepare(`SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY u.name COLLATE NOCASE`).all(wsId);
}

function createBoard(wsId, userId, name, areas) {
  const id = newId();
  db.prepare('INSERT INTO boards(id,workspace_id,name,areas,created_by,created_at) VALUES(?,?,?,?,?,?)')
    .run(id, wsId, name, JSON.stringify(areas), userId, Date.now());
  return id;
}

function meData(user) {
  const wss = db.prepare(`SELECT w.id,w.name,m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY m.joined_at`).all(user.id);
  return {
    user,
    workspaces: wss.map((w) => ({
      ...w,
      members: membersOf(w.id),
      boards: db.prepare('SELECT * FROM boards WHERE workspace_id=? AND archived=0 ORDER BY created_at').all(w.id).map(boardOut),
    })),
  };
}

/* ---------- live updates (server-sent events) ---------- */
const streams = new Map(); // boardId -> Set(res)
function broadcast(boardId, event) {
  const set = streams.get(boardId);
  if (!set) return;
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of set) res.write(line);
}
setInterval(() => { for (const set of streams.values()) for (const res of set) res.write(': ping\n\n'); }, 25_000).unref();

/* ---------- routes ---------- */
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler, opts });
};

route('GET', '/api/config', ({ user }) => ({
  appName: APP_NAME,
  signedIn: Boolean(user),
  signup: signupMode(),
  firstRun: !db.prepare('SELECT 1 FROM users LIMIT 1').get(),
  ai: aiEnabled(),
}), { public: true });

route('POST', '/api/auth/signup', async ({ req, body }) => {
  if (!loginLimit(ipOf(req))) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  const name = str(body.name, 60, 'Name');
  const email = str(body.email, 200, 'Email').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, 'Enter a valid email address.');
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8) fail(400, 'Use a password of at least 8 characters.');
  if (password.length > 200) fail(400, 'That password is too long.');
  if (q.userByEmail.get(email)) fail(409, 'An account with this email already exists. Sign in instead.');

  const invite = body.invite ? inviteRow(body.invite) : null;
  const firstRun = !db.prepare('SELECT 1 FROM users LIMIT 1').get();
  if (!invite && !firstRun && signupMode() !== 'open') fail(403, 'Sign-up is by invitation. Ask a teammate for an invite link.');

  const userId = newId();
  const now = Date.now();
  let boardId = null;
  tx(db, () => {
    db.prepare('INSERT INTO users(id,email,name,pass,created_at) VALUES(?,?,?,?,?)').run(userId, email, name, hashPassword(password), now);
    if (invite) {
      db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(invite.workspace_id, userId, invite.role, now);
    } else {
      const wsId = newId();
      const wsName = (typeof body.workspace === 'string' && body.workspace.trim().slice(0, 60)) || `${name.split(' ')[0]}'s team`;
      db.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(wsId, wsName, now);
      db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(wsId, userId, 'owner', now);
      boardId = createBoard(wsId, userId, 'Team board', TEMPLATES.team);
    }
  });
  const raw = createSession(db, userId);
  return { status: 201, body: { ok: true, boardId }, headers: { 'set-cookie': sessionCookie(raw, secureReq(req)) } };
}, { public: true });

route('POST', '/api/auth/login', ({ req, body }) => {
  if (!loginLimit(ipOf(req))) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  const email = String(body.email || '').trim().toLowerCase();
  const u = q.userByEmail.get(email);
  if (!u || !checkPassword(String(body.password || ''), u.pass)) fail(401, 'That email and password don\'t match.');
  const raw = createSession(db, u.id);
  return { body: { ok: true }, headers: { 'set-cookie': sessionCookie(raw, secureReq(req)) } };
}, { public: true });

route('POST', '/api/auth/logout', ({ req }) => {
  endSession(db, readCookie(req, COOKIE));
  return { body: { ok: true }, headers: { 'set-cookie': sessionCookie('', secureReq(req), true) } };
}, { public: true });

route('GET', '/api/me', ({ user }) => meData(user));

route('PATCH', '/api/me', ({ user, body }) => {
  if (body.name !== undefined) db.prepare('UPDATE users SET name=? WHERE id=?').run(str(body.name, 60, 'Name'), user.id);
  if (body.newPassword !== undefined) {
    const u = db.prepare('SELECT pass FROM users WHERE id=?').get(user.id);
    if (!checkPassword(String(body.password || ''), u.pass)) fail(401, 'Your current password is not right.');
    if (String(body.newPassword).length < 8) fail(400, 'Use a password of at least 8 characters.');
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPassword(String(body.newPassword)), user.id);
  }
  return { ok: true };
});

/* invites */
function inviteRow(raw) {
  const row = db.prepare('SELECT i.*,w.name AS ws_name FROM invites i JOIN workspaces w ON w.id=i.workspace_id WHERE i.token=?').get(sha256(String(raw)));
  if (!row || row.expires_at < Date.now()) fail(410, 'This invite link has expired or was turned off. Ask for a new one.');
  return row;
}
route('GET', '/api/invites/:token', ({ params }) => {
  const r = inviteRow(params.token);
  return { workspace: r.ws_name };
}, { public: true });

route('POST', '/api/invites/:token/accept', ({ user, params }) => {
  const r = inviteRow(params.token);
  if (!roleIn(r.workspace_id, user.id)) {
    db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(r.workspace_id, user.id, r.role, Date.now());
  }
  return { workspaceId: r.workspace_id };
});

route('GET', '/api/workspaces/:ws/invites', ({ user, params }) => {
  needRole(params.ws, user, 'admin');
  return db.prepare('SELECT hint,role,created_at,expires_at FROM invites WHERE workspace_id=? AND expires_at>? ORDER BY created_at DESC').all(params.ws, Date.now());
});
route('POST', '/api/workspaces/:ws/invites', ({ user, params, body }) => {
  needRole(params.ws, user, 'admin');
  const raw = token(18);
  const role = body.role === 'admin' ? 'admin' : 'member';
  const days = Math.min(30, Math.max(1, Number(body.days) || 7));
  db.prepare('INSERT INTO invites(token,hint,workspace_id,role,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
    .run(sha256(raw), raw.slice(-6), params.ws, role, user.id, Date.now(), Date.now() + days * 864e5);
  return { token: raw, role, days };
});
route('DELETE', '/api/workspaces/:ws/invites/:hint', ({ user, params }) => {
  needRole(params.ws, user, 'admin');
  db.prepare('DELETE FROM invites WHERE workspace_id=? AND hint=?').run(params.ws, params.hint);
  return { ok: true };
});

/* workspace and members */
route('PATCH', '/api/workspaces/:ws', ({ user, params, body }) => {
  needRole(params.ws, user, 'admin');
  db.prepare('UPDATE workspaces SET name=? WHERE id=?').run(str(body.name, 60, 'Workspace name'), params.ws);
  return { ok: true };
});
route('PATCH', '/api/workspaces/:ws/members/:uid', ({ user, params, body }) => {
  needRole(params.ws, user, 'admin');
  const target = roleIn(params.ws, params.uid);
  if (!target) fail(404, 'Not found.');
  const role = ['admin', 'member'].includes(body.role) ? body.role : fail(400, 'Choose admin or member.');
  if (target === 'owner') fail(400, 'The owner\'s role can\'t be changed.');
  db.prepare('UPDATE members SET role=? WHERE workspace_id=? AND user_id=?').run(role, params.ws, params.uid);
  return { ok: true };
});
route('DELETE', '/api/workspaces/:ws/members/:uid', ({ user, params }) => {
  const mine = needRole(params.ws, user, params.uid === user.id ? 'member' : 'admin');
  const target = roleIn(params.ws, params.uid);
  if (!target) fail(404, 'Not found.');
  if (target === 'owner') fail(400, mine === 'owner' && params.uid === user.id ? 'The owner can\'t leave the workspace.' : 'The owner can\'t be removed.');
  db.prepare('DELETE FROM members WHERE workspace_id=? AND user_id=?').run(params.ws, params.uid);
  return { ok: true };
});

/* boards */
route('POST', '/api/workspaces/:ws/boards', ({ user, params, body }) => {
  needRole(params.ws, user);
  const areas = body.areas ? cleanAreas(body.areas) : TEMPLATES[body.template] || TEMPLATES.team;
  const id = createBoard(params.ws, user.id, str(body.name, 60, 'Board name'), areas);
  return { status: 201, body: { id } };
});
route('GET', '/api/boards/:id', ({ user, params }) => {
  const b = boardFor(params.id, user);
  const ws = db.prepare('SELECT id,name FROM workspaces WHERE id=?').get(b.workspace_id);
  return { board: boardOut(b), workspace: { ...ws, role: b.role }, members: membersOf(b.workspace_id), me: user, ai: aiEnabled(), appName: APP_NAME };
});
route('PATCH', '/api/boards/:id', ({ user, params, body }) => {
  const b = boardFor(params.id, user);
  const name = body.name !== undefined ? str(body.name, 60, 'Board name') : b.name;
  const areas = body.areas !== undefined ? cleanAreas(body.areas) : b.areas;
  db.prepare('UPDATE boards SET name=?,areas=? WHERE id=?').run(name, JSON.stringify(areas), b.id);
  broadcast(b.id, { op: 'board', board: { id: b.id, name, areas } });
  return { ok: true, areas };
});
route('DELETE', '/api/boards/:id', ({ user, params }) => {
  const b = q.board.get(params.id);
  if (!b) fail(404, 'Not found.');
  needRole(b.workspace_id, user, 'admin');
  db.prepare('UPDATE boards SET archived=1 WHERE id=?').run(b.id);
  broadcast(b.id, { op: 'gone' });
  return { ok: true };
});

/* board documents: a small document store per board (collections cards, moves, ideas, meta) */
function docPath(params) {
  if (!COLS.has(params.col)) fail(400, 'Unknown collection.');
  if (!ID_RE.test(params.doc || 'x')) fail(400, 'Bad id.');
}
function saveDoc(b, col, id, data, user, src) {
  if (!isObj(data)) fail(400, 'Expected an object.');
  data._by = user.id;
  const json = JSON.stringify(data);
  if (json.length > (MAX_DOC[col] || MAX_DOC.default)) fail(413, 'That is too large to save.');
  q.putDoc.run(b.id, col, id, json, Date.now(), user.id);
  broadcast(b.id, { op: 'set', col, id, data, src });
}
route('GET', '/api/boards/:id/docs', ({ user, params }) => {
  const b = boardFor(params.id, user);
  const out = { cards: [], moves: [], ideas: [], meta: [] };
  for (const r of q.docs.all(b.id)) out[r.col].push({ id: r.id, data: JSON.parse(r.data) });
  return out;
});
route('POST', '/api/boards/:id/docs/:col', ({ user, params, body, src }) => {
  const b = boardFor(params.id, user);
  docPath(params);
  const id = newId();
  saveDoc(b, params.col, id, body, user, src);
  return { status: 201, body: { id } };
});
route('PUT', '/api/boards/:id/docs/:col/:doc', ({ user, params, body, src }) => {
  const b = boardFor(params.id, user);
  docPath(params);
  saveDoc(b, params.col, params.doc, body, user, src);
  return { ok: true };
});
route('PATCH', '/api/boards/:id/docs/:col/:doc', ({ user, params, body, src }) => {
  const b = boardFor(params.id, user);
  docPath(params);
  if (!isObj(body)) fail(400, 'Expected an object.');
  const row = q.doc.get(b.id, params.col, params.doc);
  if (!row) fail(404, 'That item no longer exists. Someone may have deleted it.');
  saveDoc(b, params.col, params.doc, { ...JSON.parse(row.data), ...body }, user, src);
  return { ok: true };
});
route('DELETE', '/api/boards/:id/docs/:col/:doc', ({ user, params, src }) => {
  const b = boardFor(params.id, user);
  docPath(params);
  q.delDoc.run(b.id, params.col, params.doc);
  broadcast(b.id, { op: 'delete', col: params.col, id: params.doc, src });
  return { ok: true };
});

route('GET', '/api/boards/:id/stream', ({ user, params, req, res }) => {
  const b = boardFor(params.id, user);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write(': connected\n\n');
  if (!streams.has(b.id)) streams.set(b.id, new Set());
  streams.get(b.id).add(res);
  req.on('close', () => {
    const set = streams.get(b.id);
    if (set) { set.delete(res); if (!set.size) streams.delete(b.id); }
  });
  return { stream: true };
});

route('GET', '/api/boards/:id/export', ({ user, params }) => {
  const b = boardFor(params.id, user);
  const docs = { cards: [], moves: [], ideas: [], meta: [] };
  for (const r of q.docs.all(b.id)) {
    const data = JSON.parse(r.data);
    delete data._by;
    docs[r.col].push({ id: r.id, data });
  }
  return {
    body: { app: 'taskboard', version: 1, exportedAt: new Date().toISOString(), board: { name: b.name, areas: b.areas }, docs },
    headers: { 'content-disposition': `attachment; filename="${b.name.replace(/[^\w -]+/g, '').trim() || 'board'}.json"` },
  };
});
route('POST', '/api/boards/:id/import', ({ user, params, body }) => {
  const b = boardFor(params.id, user);
  if (!isObj(body.docs)) fail(400, 'This file is not a board export.');
  let n = 0;
  tx(db, () => {
    if (body.replace) db.prepare('DELETE FROM docs WHERE board_id=?').run(b.id);
    for (const col of COLS) {
      for (const item of Array.isArray(body.docs[col]) ? body.docs[col] : []) {
        if (!item || !ID_RE.test(String(item.id)) || !isObj(item.data)) continue;
        const json = JSON.stringify({ ...item.data, _by: user.id });
        if (json.length > (MAX_DOC[col] || MAX_DOC.default)) continue;
        q.putDoc.run(b.id, col, String(item.id), json, Date.now(), user.id);
        n++;
      }
    }
    if (Array.isArray(body.areas) && body.areas.length) db.prepare('UPDATE boards SET areas=? WHERE id=?').run(JSON.stringify(cleanAreas(body.areas)), b.id);
  });
  broadcast(b.id, { op: 'reload' });
  return { imported: n };
}, { limit: 25_000_000 });

/* AI */
route('POST', '/api/ai', async ({ user, body }) => {
  if (!aiEnabled()) fail(503, 'AI is off. Add ANTHROPIC_API_KEY to turn it on.');
  if (!aiLimit(user.id)) fail(429, 'You have used the AI a lot in the last hour. Try again later.');
  const out = await askJson({ prompt: str(body.prompt, 40000, 'Prompt'), images: Array.isArray(body.images) ? body.images : [] });
  return { result: out };
}, { limit: 8_000_000 });

/* ---------- static files ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
async function serveStatic(req, res, path) {
  let file = path === '/' ? '/index.html' : path;
  if (/^\/b\/[A-Za-z0-9_-]+\/?$/.test(path)) file = '/app.html';
  if (/^\/join\/[A-Za-z0-9_-]+\/?$/.test(path)) file = '/index.html';
  const full = normalize(join(PUBLIC, file));
  if (!full.startsWith(PUBLIC)) return false;
  try {
    const s = await stat(full);
    if (!s.isFile()) return false;
    const data = await readFile(full);
    res.writeHead(200, {
      'content-type': TYPES[extname(full)] || 'application/octet-stream',
      'cache-control': extname(full) === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

/* ---------- server ---------- */
export const server = http.createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-frame-options', 'DENY');
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    if (path === '/healthz') return send(res, 200, { ok: true });
    if (!path.startsWith('/api/')) {
      if (req.method === 'GET' && await serveStatic(req, res, path)) return;
      res.writeHead(404, { 'content-type': 'text/plain' });
      return res.end('Not found');
    }
    const r = routes.find((x) => x.method === req.method && x.re.test(path));
    if (!r) fail(404, 'Not found.');
    const params = {};
    const m = path.match(r.re);
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });

    // Writes must be same-origin JSON requests, which blocks cross-site form posts.
    if (req.method !== 'GET') {
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'Send JSON.');
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) fail(403, 'Cross-site request blocked.');
    }
    const user = sessionUser(db, readCookie(req, COOKIE));
    if (!r.opts.public && !user) fail(401, 'Please sign in.');
    const body = req.method === 'GET' ? {} : await readBody(req, r.opts.limit || 2_000_000);
    const src = String(req.headers['x-client-id'] || '').slice(0, 40);
    const out = await r.handler({ req, res, user, params, body, src, query: url.searchParams });
    if (out && out.stream) return;
    if (out && (out.status || out.headers) && 'body' in out) return send(res, out.status || 200, out.body, out.headers);
    send(res, 200, out);
  } catch (e) {
    const status = e.status || 500;
    if (status >= 500) console.error(e);
    if (!res.headersSent) send(res, status, { error: status >= 500 && !e.status ? 'Something went wrong on the server.' : e.message });
    else res.end();
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  server.listen(PORT, () => console.log(`${APP_NAME} running on http://localhost:${PORT} (sign-up: ${signupMode()}, AI: ${aiEnabled() ? 'on' : 'off'})`));
}
