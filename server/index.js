// Taskboard server: plain Node, no dependencies.
// Serves the web app from /public and a JSON API under /api.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, tx } from './db.js';
import {
  COOKIE, newId, token, sha256, hashPassword, checkPassword, createSession, sessionUser,
  endSession, sessionCookie, readCookie, limiter, failLimiter, tokenUser, newApiToken,
} from './auth.js';
import { aiEnabled, aiLabel, askJson, askBoard } from './ai.js';
import { AI_TASKS } from './prompts.js';
import { scimHandler } from './scim.js';
import { boardContext, ASK_RULES, localDate } from './ask.js';
import { filesDir, maxFileMb, storageLimitMb, blobPath, blockedName, serveType, isImage, cleanName, receive, removeBlob, backupBlobs, pruneBlobs } from './files.js';
import { DatabaseSync } from 'node:sqlite';
import { createReadStream } from 'node:fs';
import { ssoConfig, startUrl as ssoStart, finish as ssoFinish } from './sso.js';
import { existsSync, readdirSync, unlinkSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { emailEnabled, sendEmail, emailLayout, checkHookUrl, hookKind, postHook, newHookSecret, describeMove, isMajor, publicUrl, STATUS_NAMES, normStatus } from './notify.js';
import { exampleDocs } from './example.js';
import { slackEnabled, sendSlack } from './slack.js';
import { on, emit } from './events.js';
import { makeQueue } from './queue.js';
import { log } from './log.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const VERSION = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const STARTED = Date.now();
const PORT = Number(process.env.PORT || 3000);
const APP_NAME = process.env.APP_NAME || 'Taskboard';
// open: anyone can sign up and gets their own workspace. invite: only the very first account, then invite links.
const signupMode = () => (process.env.SIGNUP === 'open' ? 'open' : 'invite');
const db = openDb(process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db'));

const COLS = new Set(['cards', 'moves', 'ideas', 'meta']);
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_DOC = { ideas: 1_500_000, default: 200_000 };
const ROLES = { owner: 3, admin: 2, member: 1, viewer: 0 };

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

async function readBody(req, limit, loose = false) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) fail(413, 'That is too large to save.');
    chunks.push(c);
  }
  if (!size) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  const ct = String(req.headers['content-type'] || '');
  if (loose && ct.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
  if (loose && !ct.includes('json')) return { text: raw };
  try { return JSON.parse(raw); } catch { fail(400, 'The request was not valid JSON.'); }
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
// Anyone can send an x-forwarded-for header, so it is only believed when TRUST_PROXY=1 says a proxy in front
// of the app sets it. The proxy adds the address it saw at the end of the list; earlier entries can be made up.
const ipOf = (req) => {
  if (process.env.TRUST_PROXY === '1') {
    const list = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (list.length) return list[list.length - 1];
  }
  return String(req.socket.remoteAddress || '');
};
// A page on this site to go to after sign-in. Refuses "//x" and "/\x", which browsers treat as another site,
// and control characters, which browsers drop (so "/\t/x" would become "//x").
export const localPath = (p) => (/^\/(?![/\\])[^\\\x00-\x1f\x7f]*$/.test(String(p)) ? String(p) : '/');
const loginLimit = limiter(20, 15 * 60_000);
// Sign-in counts only wrong passwords: per account, and (higher, so a team behind one address isn't locked
// out together) per network address. A successful sign-in clears the account's count.
const failByEmail = failLimiter(8, 15 * 60_000);
const failByIp = failLimiter(40, 15 * 60_000);
const minutes = (ms) => Math.max(1, Math.ceil(ms / 60_000));
const sessMeta = (req, via) => ({ ua: req.headers['user-agent'], ip: ipOf(req), via });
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
// A workspace can ask everyone to sign in with a work account. It only applies while work-account sign-in is set up,
// so removing the OIDC settings is the way back in if the company sign-in ever breaks.
const wsSsoStmt = db.prepare('SELECT require_sso FROM workspaces WHERE id=?');
function ssoBlocked(wsId, user) {
  if (!ssoConfig()) return false;
  const w = wsSsoStmt.get(wsId);
  return Boolean(w && w.require_sso) && !(user.via === 'sso' || (user.via === 'token' && user.tokenSso));
}
const ssoBlockedText = () => `This workspace asks everyone to sign in with ${(ssoConfig() || {}).label || 'a work account'}. Sign out, then choose “Continue with ${(ssoConfig() || {}).label || 'your work account'}”.`;
function needRole(wsId, user, min = 'member') {
  const role = roleIn(wsId, user.id);
  if (!role) fail(404, 'Not found.');
  if (ssoBlocked(wsId, user)) fail(403, ssoBlockedText());
  if (ROLES[role] < ROLES[min]) fail(403, min === 'member' ? 'You can view this workspace but not change it.' : 'Only workspace admins can do that.');
  return role;
}
function boardFor(id, user, min = 'viewer') {
  const b = q.board.get(id);
  if (!b) fail(404, 'Not found.');
  const role = needRole(b.workspace_id, user, min);
  return { ...b, areas: JSON.parse(b.areas), role };
}
const boardOut = (b) => ({ id: b.id, name: b.name, areas: typeof b.areas === 'string' ? JSON.parse(b.areas) : b.areas, workspaceId: b.workspace_id, rules: boardRules(b) });

/* ---------- board rules: checked here on every card write, so no page, app or script gets around them ---------- */
// checklist: no completing with unticked steps. owner: no In progress without an owner.
// approve: only workspace admins complete cards; others ask, and an admin approves or sends it back.
const RULE_KEYS = ['checklist', 'owner', 'approve'];
export function boardRules(b) {
  let r = {};
  try { r = JSON.parse(b.rules || '{}') || {}; } catch { /* keep none */ }
  return Object.fromEntries(RULE_KEYS.map((k) => [k, r[k] === true]));
}
const isApprover = (b, user) => ROLES[roleIn(b.workspace_id, user.id)] >= ROLES.admin;
function checkRules(b, card, before, user) {
  const r = boardRules(b);
  if (card.approval && typeof card.approval === 'object') {
    // A request to complete: recorded as the person who sent it (admins may put one back, as an undo does).
    if (!isApprover(b, user) && (!before || !before.approval || before.approval.by !== card.approval.by)) card.approval = { to: 'done', by: user.id, at: String(card.approval.at || new Date().toISOString()).slice(0, 30) };
  } else if (card.approval) card.approval = null;
  if (!card.approval && before && before.approval && before.approval.by !== user.id && !isApprover(b, user)) {
    fail(403, 'Only an admin, or the person who asked, can withdraw a request for approval.');
  }
  const openSteps = r.checklist && Array.isArray(card.checklist) && card.checklist.some((s) => s && typeof s === 'object' && !s.d);
  if (card.approval && openSteps) {
    // Asking to complete a card counts as completing it; unticking a step afterwards takes the request back.
    if (!before || !before.approval) fail(409, "Tick off every checklist step before asking for approval. This board's rules ask for it.");
    card.approval = null;
  }
  if (before && before.status === card.status) return;
  const to = card.status;
  if (to === 'done' && openSteps) {
    fail(409, "Tick off every checklist step before completing this card. This board's rules ask for it.");
  }
  if (to === 'doing' && r.owner && !card.assignee) fail(409, "Give this card an owner before moving it to In progress. This board's rules ask for it.");
  if (to === 'done' && r.approve && !isApprover(b, user)) fail(409, 'Completing cards on this board needs approval from an admin. Ask for approval instead.');
  if (to === 'done' && card.approval) card.approval = null;
}

/* ---------- audit log: who did what, for workspace admins ---------- */
const auditStmt = db.prepare('INSERT INTO audit(at,workspace_id,user_id,user_name,action,target,detail,ip) VALUES(?,?,?,?,?,?,?,?)');
function audit(req, wsId, user, action, target = '', detail = null) {
  const ip = req ? ipOf(req) : '';
  const ids = wsId === '*' && user && user.id
    ? db.prepare('SELECT workspace_id FROM members WHERE user_id=?').all(user.id).map((r) => r.workspace_id)
    : [wsId];
  for (const ws of ids) auditStmt.run(Date.now(), ws || null, user ? user.id : null, user ? user.name || user.email || '' : '', action, String(target || '').slice(0, 200), detail ? JSON.stringify(detail).slice(0, 2000) : null, ip);
}
const aiCap = (wsId) => {
  const w = db.prepare('SELECT ai_limit FROM workspaces WHERE id=?').get(wsId);
  return (w && w.ai_limit) || Number(process.env.AI_MONTHLY_LIMIT || 0);
};

function membersOf(wsId) {
  return db.prepare(`SELECT u.id,u.name,u.email,m.role FROM members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=? ORDER BY u.name COLLATE NOCASE`).all(wsId);
}

function createBoard(wsId, userId, name, areas) {
  const id = newId();
  db.prepare('INSERT INTO boards(id,workspace_id,name,areas,created_by,created_at) VALUES(?,?,?,?,?,?)')
    .run(id, wsId, name, JSON.stringify(areas), userId, Date.now());
  return id;
}

// Which first steps a workspace has taken, for the "getting started" list on the home page.
const has = (sql, ...a) => Boolean(db.prepare(sql).get(...a));
const IN_WS = "FROM docs d JOIN boards b ON b.id=d.board_id WHERE b.workspace_id=? AND b.archived=0";
function firstSteps(wsId, people) {
  return {
    card: has(`SELECT 1 ${IN_WS} AND d.col='cards' AND IFNULL(json_extract(d.data,'$.source'),'')<>'example' LIMIT 1`, wsId),
    moved: has(`SELECT 1 ${IN_WS} AND d.col='moves' AND json_extract(d.data,'$.kind')='move' LIMIT 1`, wsId),
    invited: people > 1 || has('SELECT 1 FROM invites WHERE workspace_id=? AND expires_at>?', wsId, Date.now()),
  };
}

function meData(user) {
  const wss = db.prepare(`SELECT w.id,w.name,w.weekend,w.require_sso,m.role FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY m.joined_at`).all(user.id);
  const { tokenId, tokenRead, tokenSso, ...me } = user;
  return {
    user: me,
    workspaces: wss.map(({ require_sso, ...w }) => {
      // Closed to this sign-in: shown, but without its boards and people, and with what to do.
      if (ssoBlocked(w.id, user)) return { ...w, requireSso: true, locked: ssoBlockedText(), members: [], boards: [], start: null };
      const members = membersOf(w.id);
      return {
        ...w,
        members,
        boards: db.prepare('SELECT * FROM boards WHERE workspace_id=? AND archived=0 ORDER BY created_at').all(w.id).map(boardOut),
        start: firstSteps(w.id, members.length),
        requireSso: Boolean(require_sso),
      };
    }),
    serverAdmin: isServerAdmin(user),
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
// Close the live updates of someone who has left or been removed from a workspace, so changes stop reaching them at once.
function cutOff(wsId, userId) { endStreams((res) => res.tbWs === wsId && res.tbUser === userId); }
// Ends the live connections that match; the page then goes to the home page (which asks to sign in if needed).
function endStreams(match) {
  for (const [boardId, set] of streams) {
    for (const res of set) {
      if (!match(res)) continue;
      set.delete(res);
      res.end(`data: ${JSON.stringify({ op: 'removed' })}\n\n`);
      herePing(boardId);
    }
    if (!set.size) streams.delete(boardId);
  }
}
// Who has the board open, and which card each person has open. Sent to everyone on the board,
// a moment after a change so a burst of changes makes one message. Only people who can see the board get it.
const hereTimers = new Map();
function herePing(boardId) {
  if (hereTimers.has(boardId)) return;
  hereTimers.set(boardId, setTimeout(() => {
    hereTimers.delete(boardId);
    const people = new Map();
    for (const res of streams.get(boardId) || []) {
      const p = people.get(res.tbUser);
      if (!p || (res.tbCardAt || 0) > p.at) people.set(res.tbUser, { id: res.tbUser, card: res.tbCard || '', at: res.tbCardAt || 0 });
    }
    broadcast(boardId, { op: 'here', people: [...people.values()].map(({ id, card }) => ({ id, card })) });
  }, Number(process.env.HERE_DELAY_MS ?? 300)));
}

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
  email: emailEnabled(),
  slack: slackEnabled(),
  sso: ssoConfig() ? { label: ssoConfig().label } : null,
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
  const newUser = { id: userId, name, email };
  if (invite) audit(req, invite.workspace_id, newUser, 'Joined with an invite link', email, { role: invite.role });
  else audit(req, '*', newUser, 'Created the workspace', email);
  const raw = createSession(db, userId, sessMeta(req, 'password'));
  return { status: 201, body: { ok: true, boardId }, headers: { 'set-cookie': sessionCookie(raw, secureReq(req)) } };
}, { public: true });

route('POST', '/api/auth/login', ({ req, body }) => {
  const email = String(body.email || '').trim().toLowerCase();
  const ip = ipOf(req);
  const byEmail = failByEmail.wait(email);
  if (byEmail) fail(429, `Too many wrong passwords for this account. Try again in ${minutes(byEmail)} min, or reset your password.`);
  const byIp = failByIp.wait(ip);
  if (byIp) fail(429, `Too many wrong passwords from this network. Try again in ${minutes(byIp)} min.`);
  const u = q.userByEmail.get(email);
  if (!u || !checkPassword(String(body.password || ''), u.pass)) {
    failByEmail.fail(email);
    failByIp.fail(ip);
    if (u) audit(req, '*', u, 'Failed sign-in attempt', email);
    fail(401, 'That email and password don\'t match.');
  }
  failByEmail.clear(email);
  audit(req, '*', u, 'Signed in', email);
  const raw = createSession(db, u.id, sessMeta(req, 'password'));
  return { body: { ok: true }, headers: { 'set-cookie': sessionCookie(raw, secureReq(req)) } };
}, { public: true });

route('POST', '/api/auth/logout', ({ req, user }) => {
  if (user) audit(req, '*', user, 'Signed out');
  endSession(db, readCookie(req, COOKIE));
  return { body: { ok: true }, headers: { 'set-cookie': sessionCookie('', secureReq(req), true) } };
}, { public: true });

/* forgotten passwords: a link by email that works once, for an hour */
const resetLimit = limiter(5, 60 * 60_000);
route('POST', '/api/auth/forgot', ({ req, body }) => {
  if (!loginLimit(ipOf(req))) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  if (!emailEnabled()) fail(503, 'Email isn\'t set up on this server. Ask the person who runs this app to reset your password.');
  const email = String(body.email || '').trim().toLowerCase();
  const u = q.userByEmail.get(email);
  // The answer is the same whether or not there is an account, so the form can't be used to find out who has one.
  if (u && resetLimit(u.id)) {
    const raw = token(24);
    db.prepare('DELETE FROM password_resets WHERE user_id=? OR expires_at<?').run(u.id, Date.now());
    db.prepare('INSERT INTO password_resets(token,user_id,expires_at) VALUES(?,?,?)').run(sha256(raw), u.id, Date.now() + 3600_000);
    const { html, text } = emailLayout('Reset your password', [{ h: 'Choose a new password', items: [{ text: 'Set a new password', link: `${publicUrl()}/reset/${raw}`, meta: 'The link works once, for the next hour.' }] }],
      'If you didn\'t ask for this, you can ignore this email. Your password stays the same.');
    queue.add('email', { to: u.email, subject: `Reset your ${APP_NAME} password`, text, html });
    audit(req, '*', u, 'Asked for a password reset link', email);
  }
  return { ok: true };
}, { public: true });
function resetRow(raw) {
  const r = db.prepare('SELECT * FROM password_resets WHERE token=?').get(sha256(String(raw || '')));
  if (!r || r.expires_at < Date.now()) fail(410, 'This link has expired or was already used. Ask for a new one from the sign-in page.');
  return r;
}
route('GET', '/api/auth/reset/:token', ({ params }) => { resetRow(params.token); return { ok: true }; }, { public: true });
route('POST', '/api/auth/reset', ({ req, body }) => {
  if (!loginLimit(ipOf(req))) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  const r = resetRow(body.token);
  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8) fail(400, 'Use a password of at least 8 characters.');
  if (password.length > 200) fail(400, 'That password is too long.');
  tx(db, () => {
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPassword(password), r.user_id);
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(r.user_id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(r.user_id); // signed out on every device
  });
  endStreams((res) => res.tbUser === r.user_id);
  const u = db.prepare('SELECT id,name,email FROM users WHERE id=?').get(r.user_id);
  audit(req, '*', u, 'Reset their password', u.email);
  return { body: { ok: true }, headers: { 'set-cookie': sessionCookie(createSession(db, u.id, sessMeta(req, 'reset')), secureReq(req)) } };
}, { public: true });

route('GET', '/api/me', ({ user }) => meData(user));

/* signed-in devices: see where you're signed in, and sign out of any of them */
export function deviceName(ua) {
  const s = String(ua || '');
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  const os = /iPhone|iPad/.test(s) ? 'iPhone or iPad' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  return browser && os ? `${browser} on ${os}` : browser || os || 'Unknown device';
}
const mySession = (req) => sha256(readCookie(req, COOKIE));
route('GET', '/api/me/sessions', ({ req, user }) => {
  const mine = mySession(req);
  const rows = db.prepare('SELECT rowid AS id, token, created_at, seen_at, ua, ip, via FROM sessions WHERE user_id=? AND expires_at>? ORDER BY seen_at DESC').all(user.id, Date.now());
  return { items: rows.map((r) => ({ id: r.id, device: deviceName(r.ua), ip: r.ip, via: r.via, created: r.created_at, seen: r.seen_at || r.created_at, current: r.token === mine })) };
});
route('DELETE', '/api/me/sessions/:id', ({ req, user, params }) => {
  const row = db.prepare('SELECT token FROM sessions WHERE rowid=? AND user_id=? AND token<>?').get(Number(params.id), user.id, mySession(req));
  if (!row) fail(404, 'That device is already signed out.');
  db.prepare('DELETE FROM sessions WHERE token=?').run(row.token);
  endStreams((res) => res.tbSess === row.token);
  audit(req, '*', user, 'Signed out a device');
  return { ok: true };
});
route('DELETE', '/api/me/sessions', ({ req, user }) => {
  const mine = mySession(req);
  const r = db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(user.id, mine);
  endStreams((res) => res.tbUser === user.id && res.tbSess !== mine);
  if (r.changes) audit(req, '*', user, 'Signed out of all other devices', String(r.changes));
  return { ok: true, count: r.changes };
});

route('PATCH', '/api/me', ({ req, user, body }) => {
  if (body.name !== undefined) db.prepare('UPDATE users SET name=? WHERE id=?').run(str(body.name, 60, 'Name'), user.id);
  if (typeof body.tz === 'string' && validTz(body.tz)) db.prepare('UPDATE users SET tz=? WHERE id=?').run(body.tz, user.id);
  if (body.lang === 'en' || body.lang === 'ar') db.prepare('UPDATE users SET lang=? WHERE id=?').run(body.lang, user.id);
  if (typeof body.digest === 'boolean') db.prepare('UPDATE users SET digest=? WHERE id=?').run(body.digest ? 1 : 0, user.id);
  if (typeof body.slack === 'boolean') db.prepare('UPDATE users SET slack=? WHERE id=?').run(body.slack ? 1 : 0, user.id);
  if (typeof body.alerts === 'boolean') db.prepare('UPDATE users SET alerts=? WHERE id=?').run(body.alerts ? 1 : 0, user.id);
  if (typeof body.digestTime === 'string') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.digestTime)) fail(400, 'Choose a time like 07:30.');
    db.prepare('UPDATE users SET digest_time=? WHERE id=?').run(body.digestTime, user.id);
  }
  if (body.newPassword !== undefined) {
    const u = db.prepare('SELECT pass FROM users WHERE id=?').get(user.id);
    if (!checkPassword(String(body.password || ''), u.pass)) fail(401, 'Your current password is not right.');
    if (String(body.newPassword).length < 8) fail(400, 'Use a password of at least 8 characters.');
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPassword(String(body.newPassword)), user.id);
    // Sign out every other device, in case the old password was known to someone else.
    const mine = sha256(readCookie(req, COOKIE));
    db.prepare('DELETE FROM sessions WHERE user_id=? AND token<>?').run(user.id, mine);
    endStreams((res) => res.tbUser === user.id && res.tbSess !== mine);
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

route('POST', '/api/invites/:token/accept', ({ req, user, params }) => {
  const r = inviteRow(params.token);
  if (!roleIn(r.workspace_id, user.id)) {
    db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(r.workspace_id, user.id, r.role, Date.now());
    audit(req, r.workspace_id, user, 'Joined with an invite link', user.email, { role: r.role });
  }
  return { workspaceId: r.workspace_id };
});

route('GET', '/api/workspaces/:ws/invites', ({ user, params }) => {
  needRole(params.ws, user, 'admin');
  return db.prepare('SELECT hint,role,created_at,expires_at FROM invites WHERE workspace_id=? AND expires_at>? ORDER BY created_at DESC').all(params.ws, Date.now());
});
route('POST', '/api/workspaces/:ws/invites', ({ req, user, params, body }) => {
  needRole(params.ws, user, 'admin');
  const raw = token(18);
  const role = ['admin', 'viewer'].includes(body.role) ? body.role : 'member';
  const days = Math.min(30, Math.max(1, Number(body.days) || 7));
  db.prepare('INSERT INTO invites(token,hint,workspace_id,role,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?)')
    .run(sha256(raw), raw.slice(-6), params.ws, role, user.id, Date.now(), Date.now() + days * 864e5);
  audit(req, params.ws, user, 'Created an invite link', `…${raw.slice(-6)}`, { role, days });
  return { token: raw, role, days };
});
route('DELETE', '/api/workspaces/:ws/invites/:hint', ({ req, user, params }) => {
  needRole(params.ws, user, 'admin');
  db.prepare('DELETE FROM invites WHERE workspace_id=? AND hint=?').run(params.ws, params.hint);
  audit(req, params.ws, user, 'Turned off an invite link', `…${params.hint}`);
  return { ok: true };
});

/* workspace and members */
route('PATCH', '/api/workspaces/:ws', ({ req, user, params, body }) => {
  needRole(params.ws, user, 'admin');
  if (body.name !== undefined) db.prepare('UPDATE workspaces SET name=? WHERE id=?').run(str(body.name, 60, 'Workspace name'), params.ws);
  if (body.aiLimit !== undefined) {
    const n = Number(body.aiLimit);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000) fail(400, 'Enter a whole number of AI requests, or 0 for no limit.');
    db.prepare('UPDATE workspaces SET ai_limit=? WHERE id=?').run(n, params.ws);
  }
  if (body.weekend !== undefined) {
    if (!['6,0', '5,6', '5', '0'].includes(body.weekend)) fail(400, 'Choose the weekend days from the list.');
    db.prepare('UPDATE workspaces SET weekend=? WHERE id=?').run(body.weekend, params.ws);
  }
  if (body.requireSso !== undefined) {
    const on = body.requireSso === true;
    if (on && !ssoConfig()) fail(400, 'Set up sign-in with a work account on the server first (OIDC settings).');
    if (on && user.via !== 'sso') fail(403, 'Sign in with your work account first, so you are not locked out yourself.');
    db.prepare('UPDATE workspaces SET require_sso=? WHERE id=?').run(on ? 1 : 0, params.ws);
    // People with this workspace open after a password sign-in are sent back to the home page.
    if (on) endStreams((res) => res.tbWs === params.ws && res.tbVia !== 'sso');
    audit(req, params.ws, user, on ? 'Required sign-in with a work account' : 'Stopped requiring sign-in with a work account');
  }
  const rest = { ...body };
  delete rest.requireSso;
  if (Object.keys(rest).length) audit(req, params.ws, user, 'Changed workspace settings', '', rest);
  return { ok: true };
});

/* ---------- automatic accounts (SCIM) from an identity provider: one secret per workspace ---------- */
route('POST', '/api/workspaces/:ws/scim', ({ req, user, params }) => {
  needRole(params.ws, user, 'admin');
  if (user.via === 'token') fail(403, 'Sign in to do that. API tokens can\'t make SCIM secrets.');
  const raw = 'scim_' + token(30);
  db.prepare('UPDATE workspaces SET scim_hash=? WHERE id=?').run(sha256(raw), params.ws);
  audit(req, params.ws, user, 'Made a new SCIM secret');
  return { token: raw, url: `${publicUrl()}/api/scim/v2` };
});
route('DELETE', '/api/workspaces/:ws/scim', ({ req, user, params }) => {
  needRole(params.ws, user, 'admin');
  db.prepare("UPDATE workspaces SET scim_hash='' WHERE id=?").run(params.ws);
  audit(req, params.ws, user, 'Turned off SCIM');
  return { ok: true };
});

/* ---------- personal API tokens, for scripts ---------- */
const tokenOut = (t) => ({ id: t.id, name: t.name, readOnly: Boolean(t.read_only), sso: Boolean(t.sso), createdAt: t.created_at, expiresAt: t.expires_at || null, usedAt: t.used_at || null });
route('GET', '/api/me/tokens', ({ user }) => ({ tokens: db.prepare('SELECT * FROM api_tokens WHERE user_id=? ORDER BY created_at DESC').all(user.id).map(tokenOut) }));
route('POST', '/api/me/tokens', ({ req, user, body }) => {
  const name = str(body.name, 60, 'Token name').trim();
  if (!name) fail(400, 'Give the token a name, such as the script it is for.');
  const days = body.days === undefined ? 90 : Number(body.days);
  if (![0, 30, 90, 365].includes(days)) fail(400, 'Choose when the token stops working from the list.');
  if (db.prepare('SELECT COUNT(*) n FROM api_tokens WHERE user_id=?').get(user.id).n >= 20) fail(400, 'You can have up to 20 tokens. Remove one you no longer use.');
  const raw = newApiToken(), id = newId(), now = Date.now();
  db.prepare('INSERT INTO api_tokens(id,user_id,name,hash,read_only,sso,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, user.id, name, sha256(raw), body.readOnly ? 1 : 0, user.via === 'sso' ? 1 : 0, now, days ? now + days * 864e5 : 0);
  audit(req, '*', user, 'Made an API token', name, { readOnly: Boolean(body.readOnly), days });
  return { status: 201, body: { token: raw, ...tokenOut(db.prepare('SELECT * FROM api_tokens WHERE id=?').get(id)) } };
});
route('DELETE', '/api/me/tokens/:tid', ({ req, user, params }) => {
  const t = db.prepare('SELECT * FROM api_tokens WHERE id=? AND user_id=?').get(params.tid, user.id);
  if (!t) fail(404, 'That token was already removed.');
  db.prepare('DELETE FROM api_tokens WHERE id=?').run(t.id);
  audit(req, '*', user, 'Removed an API token', t.name);
  return { ok: true };
});
route('PATCH', '/api/workspaces/:ws/members/:uid', ({ req, user, params, body }) => {
  needRole(params.ws, user, 'admin');
  const target = roleIn(params.ws, params.uid);
  if (!target) fail(404, 'Not found.');
  const role = ['admin', 'member', 'viewer'].includes(body.role) ? body.role : fail(400, 'Choose admin, member or viewer.');
  if (target === 'owner') fail(400, 'The owner\'s role can\'t be changed.');
  db.prepare('UPDATE members SET role=? WHERE workspace_id=? AND user_id=?').run(role, params.ws, params.uid);
  audit(req, params.ws, user, 'Changed a role', nameOf(params.uid), { role });
  return { ok: true };
});
route('DELETE', '/api/workspaces/:ws/members/:uid', ({ req, user, params }) => {
  const mine = needRole(params.ws, user, params.uid === user.id ? 'viewer' : 'admin');
  const target = roleIn(params.ws, params.uid);
  if (!target) fail(404, 'Not found.');
  if (target === 'owner') fail(400, mine === 'owner' && params.uid === user.id ? 'The owner can\'t leave the workspace.' : 'The owner can\'t be removed.');
  db.prepare('DELETE FROM members WHERE workspace_id=? AND user_id=?').run(params.ws, params.uid);
  cutOff(params.ws, params.uid);
  audit(req, params.ws, user, params.uid === user.id ? 'Left the workspace' : 'Removed a member', nameOf(params.uid));
  return { ok: true };
});

/* boards */
route('POST', '/api/workspaces/:ws/boards', ({ req, user, params, body }) => {
  needRole(params.ws, user);
  const areas = body.areas ? cleanAreas(body.areas) : TEMPLATES[body.template] || TEMPLATES.team;
  const name = str(body.name, 60, 'Board name');
  let id;
  tx(db, () => {
    id = createBoard(params.ws, user.id, name, areas);
    // The example board comes with cards that teach the board by being used.
    if (body.template === 'example') {
      const docs = exampleDocs(user.id);
      for (const col of ['cards', 'moves', 'ideas']) for (const x of docs[col]) q.putDoc.run(id, col, x.id, JSON.stringify({ ...x.data, _by: user.id }), Date.now(), user.id);
    }
  });
  audit(req, params.ws, user, 'Created a board', name);
  return { status: 201, body: { id } };
});
route('GET', '/api/boards/:id', ({ user, params }) => {
  const b = boardFor(params.id, user);
  const ws = db.prepare('SELECT id,name,weekend FROM workspaces WHERE id=?').get(b.workspace_id);
  return { board: boardOut(b), workspace: { ...ws, role: b.role }, members: membersOf(b.workspace_id), me: user, ai: aiEnabled(), email: emailEnabled(), appName: APP_NAME, files: { maxFileMb: maxFileMb() },
    boards: db.prepare('SELECT id,name FROM boards WHERE workspace_id=? AND archived=0 ORDER BY created_at').all(b.workspace_id) };
});
route('PATCH', '/api/boards/:id', ({ req, user, params, body }) => {
  const b = boardFor(params.id, user, 'member');
  const name = body.name !== undefined ? str(body.name, 60, 'Board name') : b.name;
  const areas = body.areas !== undefined ? cleanAreas(body.areas) : b.areas;
  db.prepare('UPDATE boards SET name=?,areas=? WHERE id=?').run(name, JSON.stringify(areas), b.id);
  broadcast(b.id, { op: 'board', board: { id: b.id, name, areas, rules: boardRules(b) } });
  audit(req, b.workspace_id, user, 'Changed board settings', name);
  return { ok: true, areas };
});
route('PUT', '/api/boards/:id/rules', ({ req, user, params, body }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  if (!isObj(body)) fail(400, 'Expected an object.');
  const rules = Object.fromEntries(RULE_KEYS.map((k) => [k, body[k] === true]));
  db.prepare('UPDATE boards SET rules=? WHERE id=?').run(JSON.stringify(rules), b.id);
  broadcast(b.id, { op: 'board', board: { id: b.id, name: b.name, areas: b.areas, rules } });
  const on = RULE_KEYS.filter((k) => rules[k]);
  audit(req, b.workspace_id, user, 'Changed board rules', `${b.name}: ${on.length ? on.join(', ') : 'none'}`);
  return { rules };
});
route('DELETE', '/api/boards/:id', ({ req, user, params }) => {
  const b = q.board.get(params.id);
  if (!b) fail(404, 'Not found.');
  needRole(b.workspace_id, user, 'admin');
  db.prepare('UPDATE boards SET archived=1 WHERE id=?').run(b.id);
  audit(req, b.workspace_id, user, 'Deleted a board', b.name);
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
  const before = q.doc.get(b.id, col, id);
  const was = before ? JSON.parse(before.data) : null;
  let changed = false;
  if (col === 'cards' && (data.status === 'sort' || data.status === 'hold')) data.status = normStatus(data.status);
  if (col === 'cards') { const sent = JSON.stringify(data.approval ?? null); checkRules(b, data, was, user); changed = JSON.stringify(data.approval ?? null) !== sent; }
  const json = JSON.stringify(data);
  if (json.length > (MAX_DOC[col] || MAX_DOC.default)) fail(413, 'That is too large to save.');
  q.putDoc.run(b.id, col, id, json, Date.now(), user.id);
  broadcast(b.id, { op: 'set', col, id, data, src: changed ? undefined : src });
  afterSave(b, col, id, data, was, user);
}
route('GET', '/api/boards/:id/docs', ({ user, params }) => {
  const b = boardFor(params.id, user);
  const out = { cards: [], moves: [], ideas: [], meta: [] };
  for (const r of q.docs.all(b.id)) out[r.col].push({ id: r.id, data: JSON.parse(r.data) });
  return out;
});
route('POST', '/api/boards/:id/docs/:col', ({ user, params, body, src }) => {
  const b = boardFor(params.id, user, 'member');
  docPath(params);
  const id = newId();
  saveDoc(b, params.col, id, body, user, src);
  return { status: 201, body: { id } };
});
route('PUT', '/api/boards/:id/docs/:col/:doc', ({ user, params, body, src }) => {
  const b = boardFor(params.id, user, 'member');
  docPath(params);
  saveDoc(b, params.col, params.doc, body, user, src);
  return { ok: true };
});
route('PATCH', '/api/boards/:id/docs/:col/:doc', ({ user, params, body, src }) => {
  const b = boardFor(params.id, user, 'member');
  docPath(params);
  if (!isObj(body)) fail(400, 'Expected an object.');
  const row = q.doc.get(b.id, params.col, params.doc);
  if (!row) fail(404, 'That item no longer exists. Someone may have deleted it.');
  saveDoc(b, params.col, params.doc, { ...JSON.parse(row.data), ...body }, user, src);
  return { ok: true };
});
route('DELETE', '/api/boards/:id/docs/:col/:doc', ({ user, params, src }) => {
  const b = boardFor(params.id, user, 'member');
  docPath(params);
  q.delDoc.run(b.id, params.col, params.doc);
  broadcast(b.id, { op: 'delete', col: params.col, id: params.doc, src });
  if (params.col === 'cards') emit('card.deleted', { board: b, id: params.doc, user });
  if (params.col === 'cards') for (const f of db.prepare('SELECT id FROM files WHERE board_id=? AND card_id=?').all(b.id, params.doc)) dropFile(f.id);
  return { ok: true };
});

route('GET', '/api/boards/:id/stream', ({ user, params, req, res }) => {
  const b = boardFor(params.id, user);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.write(': connected\n\n');
  res.tbUser = user.id;
  res.tbWs = b.workspace_id;
  res.tbSess = sha256(readCookie(req, COOKIE));
  res.tbVia = user.via === 'token' && user.tokenSso ? 'sso' : user.via;
  res.tbSid = token(12);
  res.write(`data: ${JSON.stringify({ op: 'hello', sid: res.tbSid })}\n\n`);
  if (!streams.has(b.id)) streams.set(b.id, new Set());
  streams.get(b.id).add(res);
  herePing(b.id);
  req.on('close', () => {
    const set = streams.get(b.id);
    if (set) { set.delete(res); if (!set.size) streams.delete(b.id); }
    herePing(b.id);
  });
  return { stream: true };
});
// The page says which card it has open ('' for none). sid is the id its live connection was given.
route('POST', '/api/boards/:id/here', ({ user, params, body }) => {
  const b = boardFor(params.id, user);
  const card = String(body.card || '');
  if (card && !ID_RE.test(card)) fail(400, 'Bad id.');
  const res = [...(streams.get(b.id) || [])].find((r) => r.tbSid === String(body.sid || '') && r.tbUser === user.id);
  if (!res) return { ok: false };
  if (res.tbCard !== card) { res.tbCard = card; res.tbCardAt = Date.now(); herePing(b.id); }
  return { ok: true };
});

route('GET', '/api/boards/:id/export', ({ req, user, params }) => {
  const b = boardFor(params.id, user);
  const docs = { cards: [], moves: [], ideas: [], meta: [] };
  for (const r of q.docs.all(b.id)) {
    const data = JSON.parse(r.data);
    delete data._by;
    docs[r.col].push({ id: r.id, data });
  }
  audit(req, b.workspace_id, user, 'Downloaded a board backup', b.name);
  return {
    body: { app: 'taskboard', version: 1, exportedAt: new Date().toISOString(), board: { name: b.name, areas: b.areas }, docs },
    headers: { 'content-disposition': `attachment; filename="${b.name.replace(/[^\w -]+/g, '').trim() || 'board'}.json"` },
  };
});
route('POST', '/api/boards/:id/import', ({ req, user, params, body }) => {
  const b = boardFor(params.id, user, 'member');
  if (!isObj(body.docs)) fail(400, 'This file is not a board export.');
  let n = 0;
  tx(db, () => {
    if (body.replace) db.prepare('DELETE FROM docs WHERE board_id=?').run(b.id);
    for (const col of COLS) {
      for (const item of Array.isArray(body.docs[col]) ? body.docs[col] : []) {
        if (!item || !ID_RE.test(String(item.id)) || !isObj(item.data)) continue;
        if (col === 'cards' && (item.data.status === 'sort' || item.data.status === 'hold')) item.data.status = normStatus(item.data.status);
        if (col === 'cards' && Array.isArray(item.data.files)) item.data.files = item.data.files.filter((f) => f && db.prepare('SELECT 1 FROM files WHERE id=? AND board_id=?').get(String(f.id), b.id));
        const json = JSON.stringify({ ...item.data, _by: user.id });
        if (json.length > (MAX_DOC[col] || MAX_DOC.default)) continue;
        q.putDoc.run(b.id, col, String(item.id), json, Date.now(), user.id);
        n++;
      }
    }
    if (Array.isArray(body.areas) && body.areas.length) db.prepare('UPDATE boards SET areas=? WHERE id=?').run(JSON.stringify(cleanAreas(body.areas)), b.id);
  });
  // Files no card links to any more (their cards were replaced) are removed, so they don't stay on disk unseen.
  const linked = new Set();
  for (const r of db.prepare("SELECT data FROM docs WHERE board_id=? AND col='cards'").all(b.id)) for (const f of JSON.parse(r.data).files || []) if (f && f.id) linked.add(String(f.id));
  for (const f of db.prepare('SELECT id FROM files WHERE board_id=?').all(b.id)) if (!linked.has(f.id)) dropFile(f.id);
  broadcast(b.id, { op: 'reload' });
  audit(req, b.workspace_id, user, 'Imported into a board', b.name, { items: n });
  return { imported: n };
}, { limit: 25_000_000 });

/* ---------- messages that leave the app ---------- */
const logErr = (e) => log('error', String(e && e.message ? e.message : e));
const userRow = db.prepare('SELECT id,email,name,tz,lang,digest,digest_time,alerts,slack FROM users WHERE id=?');
const nameOf = (id) => (id === 'inbox' ? 'Email' : (userRow.get(id) || {}).name || 'Someone');
const boardLink = (b) => `${publicUrl()}/b/${b.id}`;
// A link that opens the board with one card open.
const cardLink = (boardId, cardId) => `${publicUrl()}/b/${boardId}?card=${encodeURIComponent(cardId)}`;
export function validTz(tz) {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return Boolean(tz); } catch { return false; }
}

// Every card and history write announces itself; what happens next (alerts, the bell, webhooks, Slack) listens.
function afterSave(b, col, id, data, before, user) {
  if (col === 'cards') emit('card.saved', { board: b, id, card: data, before, user });
  if (col === 'moves' && !before) emit('history.added', { board: b, id, move: data, user });
}
on('card.saved', ({ board: b, id, card, before, user }) => {
  if (!card.assignee || card.assignee === user.id || (before && before.assignee === card.assignee) || ['done', 'dropped'].includes(card.status)) return;
  alertAssigned(b, id, card, user);
  if (roleIn(b.workspace_id, card.assignee)) {
    const who = user.name || nameOf(user.id);
    notify(b, card.assignee, id, 'assigned', who, `${who} gave you “${String(card.title || 'a card').slice(0, 120)}”`);
  }
});
// Approvals: admins hear about a request; the person who asked hears the answer.
on('card.saved', ({ board: b, id, card, before, user }) => {
  const was = before && before.approval, now = card.approval;
  const title = `“${String(card.title || 'a card').slice(0, 120)}”`;
  const who = user.name || nameOf(user.id);
  if (now && (!was || was.by !== now.by)) {
    // Say what there is to check, so the approver knows before opening the card.
    const steps = Array.isArray(card.checklist) ? card.checklist.filter((s) => s && typeof s === 'object') : [];
    const files = Array.isArray(card.files) ? card.files.filter((f) => f && !f.old).length : 0;
    const bits = [steps.length ? `${steps.filter((s) => s.d).length} of ${steps.length} steps done` : '', files ? (files === 1 ? '1 file' : `${files} files`) : ''].filter(Boolean);
    const what = bits.length ? ` (${bits.join(', ')})` : '';
    for (const m of membersOf(b.workspace_id)) {
      if (m.id !== user.id && ROLES[m.role] >= ROLES.admin) notify(b, m.id, id, 'approval', who, `${who} asked you to approve completing ${title}${what}`);
    }
  } else if (was && !now && was.by !== user.id && roleIn(b.workspace_id, was.by)) {
    notify(b, was.by, id, 'approval', who, card.status === 'done' ? `${who} approved ${title}. It is complete.` : `${who} sent ${title} back. It is not complete yet.`);
  }
});
on('history.added', ({ board, move, user }) => fireHooks(board.id, move, user));
on('history.added', ({ board, move, user }) => notifyMove(board, move, user));

/* ---------- "For you": what happened on your cards, and where you were mentioned ---------- */
// @Sara or @sara.khan (the part of the email before the @). A first name only counts when no one else shares it.
const MENTION_RE = /(^|[^\p{L}\p{N}_.@-])@([\p{L}\p{N}_][\p{L}\p{N}_.-]*)/gu;
export function mentionsIn(text, members) {
  const first = (p) => String(p.name || '').trim().split(/\s+/)[0].toLowerCase();
  const local = (p) => String(p.email || '').split('@')[0].toLowerCase();
  const ids = new Set();
  for (const m of String(text || '').matchAll(MENTION_RE)) {
    const k = m[2].replace(/[.-]+$/, '').toLowerCase();
    const byEmail = members.find((p) => local(p) === k);
    const byName = members.filter((p) => first(p) === k);
    const hit = byEmail || (byName.length === 1 ? byName[0] : null);
    if (hit) ids.add(hit.id);
  }
  return ids;
}
const noteStmt = db.prepare('INSERT INTO notifications(user_id,workspace_id,board_id,card_id,kind,actor,text,at) VALUES(?,?,?,?,?,?,?,?)');
function notify(b, userId, cardId, kind, actor, text) {
  noteStmt.run(userId, b.workspace_id, b.id, String(cardId), kind, actor, text.slice(0, 400), Date.now());
  db.prepare('DELETE FROM notifications WHERE user_id=? AND id NOT IN (SELECT id FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 200)').run(userId, userId);
  // Tell their open boards, so the bell updates at once.
  for (const set of streams.values()) for (const res of set) if (res.tbUser === userId) res.write(`data: ${JSON.stringify({ op: 'notify' })}\n\n`);
  emit('notification', { board: b, userId, cardId, kind, actor, text, link: cardLink(b.id, cardId) });
}
// A history record (a move, comment or edit) tells the people it concerns: anyone mentioned, the people in the
// comment thread it replies to, and the card's owner.
function notifyMove(b, m, user) {
  if (!m || !m.card) return;
  const row = q.doc.get(b.id, 'cards', String(m.card));
  const card = row ? JSON.parse(row.data) : {};
  const who = user.name || nameOf(user.id);
  const title = `“${String(m.title || card.title || 'a card').slice(0, 120)}”`;
  const comment = String(m.comment || '').trim();
  const members = membersOf(b.workspace_id);
  const told = new Set([user.id]);
  for (const id of mentionsIn(comment, members)) {
    if (told.has(id)) continue;
    told.add(id);
    notify(b, id, m.card, 'mention', who, `${who} mentioned you on ${title}: ${comment.slice(0, 300)}`);
  }
  // A reply: the person who wrote the comment, then everyone who replied before. Only comments on the same card count.
  const parent = m.re ? q.doc.get(b.id, 'moves', String(m.re)) : null;
  const first = parent ? JSON.parse(parent.data) : null;
  if (first && first.card === m.card && comment) {
    const earlier = db.prepare("SELECT json_extract(data,'$._by') AS by FROM docs WHERE board_id=? AND col='moves' AND json_extract(data,'$.re')=? ORDER BY updated_at").all(b.id, String(m.re)).map((r) => r.by);
    for (const id of [first._by, ...earlier]) {
      if (!id || told.has(id) || !members.some((p) => p.id === id)) continue;
      told.add(id);
      notify(b, id, m.card, 'reply', who, `${who} replied to ${id === first._by ? 'your comment' : 'a comment you replied to'} on ${title}: ${comment.slice(0, 300)}`);
    }
  }
  const owner = card.assignee;
  if (!owner || told.has(owner) || !members.some((p) => p.id === owner)) return;
  const kind = { note: 'comment', move: 'moved', priority: 'updated', edit: 'updated' }[m.kind];
  if (!kind) return; // new cards (the owner hears when it is given to them), ticked steps and reviews
  const line = describeMove(m, who);
  if (line) notify(b, owner, m.card, kind, who, line);
}
// Slack: everything that reaches the bell also goes to the person in Slack, unless they turned it off.
on('notification', ({ board, userId, text, link }) => {
  if (!slackEnabled()) return;
  const u = userRow.get(userId);
  if (u && u.slack) queue.add('slack', { userId, text, boardName: board.name, link });
});
const slackTestLimit = limiter(5, 10 * 60_000);
route('POST', '/api/me/slack-test', async ({ user }) => {
  if (!slackEnabled()) fail(503, "Slack isn't set up on this server.");
  if (!slackTestLimit(user.id)) fail(429, 'Too many test messages. Wait a few minutes and try again.');
  let sent;
  try {
    // Look the person up again, in case they just changed the email on their Slack account.
    sent = await sendSlack(user.email, { text: `This is a test from ${APP_NAME}. You'll get a message here when someone gives you a card, comments on or moves one of your cards, or mentions you.`, appName: APP_NAME }, { fresh: true });
  } catch (e) { fail(502, e.message); }
  if (!sent) fail(404, `There's no Slack account with the email ${user.email}. Your Slack email needs to be the one you sign in with here.`);
  return { ok: true };
});
route('GET', '/api/notifications', ({ user }) => {
  const rows = db.prepare(`SELECT n.*, b.name AS board FROM notifications n JOIN boards b ON b.id=n.board_id AND b.archived=0
    JOIN members m ON m.workspace_id=n.workspace_id AND m.user_id=n.user_id WHERE n.user_id=? ORDER BY n.id DESC LIMIT 40`).all(user.id);
  return {
    items: rows.map((r) => ({ id: r.id, board: r.board_id, boardName: r.board, card: r.card_id, kind: r.kind, actor: r.actor, text: r.text, at: r.at, seen: Boolean(r.seen) })),
    unseen: rows.filter((r) => !r.seen).length,
  };
});
route('POST', '/api/notifications/seen', ({ user, body }) => {
  if (Array.isArray(body.ids)) for (const id of body.ids.slice(0, 200)) db.prepare('UPDATE notifications SET seen=1 WHERE user_id=? AND id=?').run(user.id, Number(id));
  else db.prepare('UPDATE notifications SET seen=1 WHERE user_id=?').run(user.id);
  return { ok: true };
});

/* ---------- search: cards and comments on every board you can see (index in server/db.js) ---------- */
// Each word must appear; the last one may be the start of a word, so results come as you type.
export function ftsQuery(text) {
  const words = String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return words.slice(0, 8).map((w, i, a) => `"${w}"${i === a.length - 1 ? '*' : ''}`).join(' ');
}
const searchLimit = limiter(120, 60_000);
route('GET', '/api/search', ({ user, query }) => {
  if (!searchLimit(user.id)) fail(429, 'Too many searches. Wait a moment and try again.');
  const match = ftsQuery(query.get('q'));
  if (!match) return { items: [] };
  const boards = db.prepare('SELECT b.id, b.name FROM boards b JOIN members m ON m.workspace_id=b.workspace_id AND m.user_id=? WHERE b.archived=0').all(user.id);
  const names = new Map(boards.map((b) => [b.id, b.name]));
  const only = query.get('board');
  const ids = only ? (names.has(only) ? [only] : []) : [...names.keys()];
  if (!ids.length) return { items: [] };
  // Matches in the title count five times as much as matches in the notes or comments.
  const rows = db.prepare(`SELECT board_id, card_id, col, bm25(search, 5.0, 1.0) AS rank, snippet(search, 1, char(1), char(2), '…', 12) AS snip
    FROM search WHERE search MATCH ? AND board_id IN (SELECT value FROM json_each(?)) ORDER BY rank LIMIT 400`).all(match, JSON.stringify(ids));
  const status = String(query.get('status') || '');
  const want = status === 'open' ? new Set(LIVE) : status ? new Set(status.split(',')) : null;
  const owner = query.get('owner') === 'me' ? user.id : query.get('owner') || '';
  const pri = query.get('priority') || '';
  const max = Math.min(Math.max(Number(query.get('limit')) || 20, 1), 50);
  const seen = new Set(), items = [];
  for (const r of rows) {
    const key = r.board_id + '/' + r.card_id;
    if (seen.has(key)) continue;
    seen.add(key);
    const doc = q.doc.get(r.board_id, 'cards', r.card_id);
    if (!doc) continue; // a comment on a card that was deleted
    const c = JSON.parse(doc.data);
    if ((want && !want.has(c.status)) || (owner && c.assignee !== owner) || (pri && c.priority !== pri)) continue;
    items.push({
      board: r.board_id, boardName: names.get(r.board_id), id: r.card_id, title: String(c.title || 'Untitled').slice(0, 200),
      status: c.status || '', priority: c.priority || '', due: c.due || '', assignee: c.assignee || '',
      // The matching words are marked with \u0001 … \u0002; the page turns them into highlights.
      match: r.col === 'moves' ? 'comment' : 'card', snippet: /\u0001/.test(r.snip || '') ? String(r.snip).replace(/\s+/g, ' ').trim().slice(0, 300) : '',
    });
    if (items.length >= max) break;
  }
  return { items };
});

/* "My work": the open cards given to you, from every board you can see */
route('GET', '/api/my-work', ({ user }) => {
  const rows = db.prepare(`SELECT d.id, d.data, b.id AS board_id, b.name AS board FROM docs d JOIN boards b ON b.id=d.board_id AND b.archived=0
    JOIN members m ON m.workspace_id=b.workspace_id AND m.user_id=? WHERE d.col='cards' AND json_extract(d.data,'$.assignee')=?`).all(user.id, user.id);
  const items = [];
  for (const r of rows) {
    const c = JSON.parse(r.data);
    if (!LIVE.includes(c.status) || c.type === 'epic') continue;
    items.push({ board: r.board_id, boardName: r.board, id: r.id, title: String(c.title || 'Untitled').slice(0, 200), status: c.status, priority: c.priority || '', due: c.due || '', waiting: c.waiting || '' });
  }
  return { items };
});

function alertAssigned(b, id, card, by) {
  if (!emailEnabled()) return;
  const u = userRow.get(card.assignee);
  if (!u || !u.alerts || !roleIn(b.workspace_id, u.id)) return;
  const meta = [b.name, card.due ? `due ${card.due}` : '', card.priority].filter(Boolean).join(' · ');
  const { html, text } = emailLayout(`${by.name} assigned you a card`, [{ h: 'Card', items: [{ text: card.title || 'Untitled', link: cardLink(b.id, id), meta }] }],
    'You get this email when someone gives you a card. Turn it off under your name on the home page.');
  queue.add('email', { to: u.email, subject: `${by.name} assigned you: ${String(card.title || '').slice(0, 80)}`, text, html });
}

function fireHooks(boardId, move, user) {
  const row = db.prepare('SELECT id,name,hooks FROM boards WHERE id=?').get(boardId);
  const hooks = JSON.parse(row.hooks || '[]');
  if (!hooks.length) return;
  const line = describeMove(move, user.name || nameOf(user.id));
  if (!line) return;
  for (const h of hooks) {
    if (h.events === 'major' && !isMajor(move)) continue;
    queue.add('webhook', { board: row.id, hook: h.id, id: 'msg_' + newId(), text: `${line} · ${row.name}`, link: `${publicUrl()}/b/${row.id}`, event: move.kind });
  }
}

/* ---------- sending to other services, with retries (server/queue.js) ---------- */
export const queue = makeQueue(db);
queue.handle('email', (m) => sendEmail(m));
// The address is read when sending, so a removed connection gets nothing and the address isn't kept in the queue.
queue.handle('webhook', async ({ board, hook, id, text, link, event }) => {
  const find = () => { const r = db.prepare('SELECT hooks FROM boards WHERE id=? AND archived=0').get(board); return r ? JSON.parse(r.hooks || '[]') : []; };
  const h = find().find((x) => x.id === hook);
  if (!h) return;
  let error = null;
  try { await postHook(h.url, { text, link, event }, { secret: h.secret, id }); } catch (e) { error = e; }
  // Record how it went on the connection, for the board settings (read again: it may have changed meanwhile).
  const hooks = find();
  const now = hooks.find((x) => x.id === hook);
  if (now) { now.last = error ? String(error.message || error).slice(0, 120) : 'ok'; now.lastAt = Date.now(); db.prepare('UPDATE boards SET hooks=? WHERE id=?').run(JSON.stringify(hooks), board); }
  if (error) { if (/inside your network/.test(error.message)) error.permanent = true; throw error; }
});
const SLACK_FOR_GOOD = new Set(['invalid_auth', 'not_authed', 'token_revoked', 'account_inactive', 'missing_scope', 'channel_not_found', 'user_not_found']);
queue.handle('slack', async ({ userId, text, boardName, link }) => {
  if (!slackEnabled()) return;
  const u = userRow.get(userId);
  if (!u || !u.slack) return; // turned off since
  try { await sendSlack(u.email, { text, boardName, link, appName: APP_NAME }); } catch (e) { if (SLACK_FOR_GOOD.has(e.code)) e.permanent = true; throw e; }
});

/* morning email: one per person per work day, only when something needs them */
function localParts(now, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(now).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday) };
}
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const LIVE = ['todo', 'doing', 'waiting'];

// The bell: when a card's due time passes, its owner hears about it, once per due date and time.
// Only cards with a due time: a card due on a day turns late at midnight, and the morning email covers those.
export function runDueAlerts(now = new Date()) {
  let sent = 0;
  const rows = db.prepare(`SELECT d.board_id AS bid, d.id, d.data FROM docs d JOIN boards b ON b.id=d.board_id
    WHERE b.archived=0 AND d.col='cards' AND json_extract(d.data,'$.dueTime') GLOB '[0-2][0-9]:[0-5][0-9]'
      AND COALESCE(json_extract(d.data,'$.assignee'),'')<>'' AND json_extract(d.data,'$.status') NOT IN ('done','dropped')`).all();
  for (const r of rows) {
    const c = JSON.parse(r.data);
    const u = userRow.get(String(c.assignee));
    if (!u) continue;
    const t = localParts(now, validTz(u.tz) ? u.tz : process.env.DEFAULT_TZ || 'UTC');
    if (c.due !== t.day || c.dueTime > t.hm) continue;
    const b = q.board.get(r.bid);
    if (!b || !roleIn(b.workspace_id, u.id)) continue;
    if (!db.prepare('INSERT OR IGNORE INTO due_alerts(board_id,card_id,due) VALUES(?,?,?)').run(r.bid, r.id, `${c.due} ${c.dueTime}`).changes) continue;
    notify(b, u.id, r.id, 'overdue', APP_NAME, `“${String(c.title || 'A card').slice(0, 120)}” is overdue: it was due at ${c.dueTime} today.`);
    sent++;
  }
  return sent;
}

export function buildDigest(u, day) {
  const rows = db.prepare(`SELECT d.id, d.data, b.id AS board_id, b.name AS board FROM docs d JOIN boards b ON b.id=d.board_id JOIN members m ON m.workspace_id=b.workspace_id AND m.user_id=?
    WHERE b.archived=0 AND d.col='cards' AND json_extract(d.data,'$.assignee')=?`).all(u.id, u.id);
  const week = addDays(day, 7);
  const groups = { late: [], today: [], doing: [], waiting: [], soon: [] };
  for (const r of rows) {
    const c = JSON.parse(r.data);
    if (!LIVE.includes(c.status) || c.type === 'epic') continue;
    const item = { text: c.title || 'Untitled', link: cardLink(r.board_id, r.id), meta: [r.board, c.priority, c.due ? `due ${c.due}` : '', c.status === 'waiting' && c.waiting ? `waiting on ${c.waiting}` : ''].filter(Boolean).join(' · '), pri: c.priority || 'P9', due: c.due || '9999' };
    if (c.due && c.due < day) groups.late.push(item);
    else if (c.due === day) groups.today.push(item);
    else if (c.status === 'doing') groups.doing.push(item);
    else if (c.status === 'waiting') groups.waiting.push(item);
    else if (c.due && c.due <= week) groups.soon.push(item);
  }
  const by = (a, b) => (a.pri + a.due < b.pri + b.due ? -1 : 1);
  const sections = [
    ['Overdue', groups.late], ['Due today', groups.today], ['In progress', groups.doing],
    ['Waiting on others', groups.waiting], ['Due in the next 7 days', groups.soon],
  ].filter(([, l]) => l.length).map(([h, l]) => ({ h, items: l.sort(by).slice(0, 10) }));
  if (!sections.length) return null;
  const n = (k) => groups[k].length;
  const subject = [n('late') && `${n('late')} overdue`, n('today') && `${n('today')} due today`, n('doing') && `${n('doing')} in progress`].filter(Boolean).join(', ') || 'what is coming up';
  const { html, text } = emailLayout(`Good morning, ${String(u.name).split(' ')[0]}`, sections,
    'You get this email on work days when cards need you. Change the time or turn it off under your name on the home page.');
  return { subject: `Your cards today: ${subject}`, html, text };
}

export async function runDigests(now = new Date()) {
  if (!emailEnabled()) return 0;
  let sent = 0;
  for (const u of db.prepare('SELECT id,email,name,tz,digest_time FROM users WHERE digest=1').all()) {
    const tz = validTz(u.tz) ? u.tz : process.env.DEFAULT_TZ || 'UTC';
    const t = localParts(now, tz);
    if (t.hm < (u.digest_time || '07:30')) continue;
    const ws = db.prepare('SELECT w.weekend FROM members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=? ORDER BY m.joined_at LIMIT 1').get(u.id);
    if (String(ws ? ws.weekend : '6,0').split(',').map(Number).includes(t.dow)) continue;
    const marked = db.prepare('INSERT OR IGNORE INTO digests(user_id,day) VALUES(?,?)').run(u.id, t.day);
    if (!marked.changes) continue;
    const mail = buildDigest(u, t.day);
    if (!mail) continue;
    queue.add('email', { to: u.email, ...mail });
    sent++;
  }
  return sent;
}

/* adding cards from email or other apps (Power Automate, Zapier, an inbound email service) */
const inboxLimit = limiter(120, 60 * 60_000);
route('POST', '/api/in/:token', ({ params, body }) => {
  const b = db.prepare('SELECT * FROM boards WHERE inbox=? AND archived=0').get(sha256(String(params.token)));
  if (!b) fail(404, 'Not found.');
  if (!inboxLimit(b.id)) fail(429, 'Too many cards in the last hour.');
  const pick = (...keys) => { for (const k of keys) { const v = k.split('.').reduce((o, x) => (o && typeof o === 'object' ? o[x] : undefined), body); if (typeof v === 'string' && v.trim()) return v.trim(); } return ''; };
  let title = pick('title', 'subject', 'Subject');
  const text = pick('text', 'TextBody', 'stripped-text', 'body-plain', 'body', 'description');
  const fromRaw = pick('from_email', 'FromFull.Email', 'sender', 'from', 'From');
  const from = ((fromRaw.match(/<([^>]+)>/) || [])[1] || fromRaw).toLowerCase();
  while (/^(re|fw|fwd|aw|tr)\s*:\s*/i.test(title)) title = title.replace(/^(re|fw|fwd|aw|tr)\s*:\s*/i, '');
  if (!title) title = text.split('\n').map((l) => l.trim()).find(Boolean) || '';
  if (!title) fail(400, 'Send a title or subject for the card.');
  let priority = '';
  const pm = title.match(/(^|\s)p([0-3])(?=\s|$)/i);
  if (pm) { priority = 'P' + pm[2]; title = title.replace(pm[0], ' ').replace(/\s+/g, ' ').trim(); }
  const members = membersOf(b.workspace_id);
  const owner = members.find((m) => m.email === (pick('assignee_email') || from).toLowerCase());
  const due = /^\d{4}-\d{2}-\d{2}$/.test(pick('due')) ? pick('due') : '';
  const areas = JSON.parse(b.areas);
  const area = areas.find((a) => a.k === pick('area')) ? pick('area') : areas[0].k;
  const now = new Date().toISOString();
  const card = {
    title: title.slice(0, 200), area, assignee: owner ? owner.id : '', status: 'todo', priority, due, start: '', remind: '', repeat: '',
    type: 'task', parent: '', next: '', waiting: '', checklist: [], note: text.slice(0, 8000), asOf: '', order: -Date.now(),
    createdAt: now, updatedAt: now, source: from ? 'email' : 'webhook', idea: '',
  };
  const writer = owner ? { id: owner.id, name: owner.name } : { id: 'inbox', name: 'Email' };
  const board = { ...b, areas };
  const id = newId();
  saveDoc(board, 'cards', id, card, writer, '');
  saveDoc(board, 'moves', newId(), { card: id, title: card.title, from: '', to: 'todo', pTo: priority, comment: '', changes: from ? `Added by email from ${from}` : 'Added from another app', at: now, kind: 'created' }, writer, '');
  return { status: 201, body: { ok: true, id } };
}, { public: true, anyBody: true, limit: 2_000_000 });

/* board connections: Teams / Slack webhooks and the card intake address (workspace admins) */
const maskUrl = (u) => { try { const x = new URL(u); return `${x.protocol}//${x.host}/…${x.pathname.length > 16 ? x.pathname.slice(-4) : ''}`; } catch { return '…'; } };
route('GET', '/api/boards/:id/integrations', ({ user, params }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  const hooks = JSON.parse(b.hooks || '[]').map((h) => ({ id: h.id, url: maskUrl(h.url), kind: hookKind(h.url), events: h.events, signed: Boolean(h.secret), last: h.last || '', lastAt: h.lastAt || 0 }));
  return { hooks, inbox: Boolean(b.inbox), email: emailEnabled() };
});
route('POST', '/api/boards/:id/hooks', ({ req, user, params, body }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  const problem = checkHookUrl(body.url);
  if (problem) fail(400, problem);
  const hooks = JSON.parse(b.hooks || '[]');
  if (hooks.length >= 5) fail(400, 'A board can send to at most 5 places.');
  // Every connection gets a signing secret. It is shown once, here; Teams and Slack ignore the signature.
  const secret = newHookSecret();
  hooks.push({ id: newId(), url: String(body.url).trim(), events: body.events === 'major' ? 'major' : 'all', secret });
  db.prepare('UPDATE boards SET hooks=? WHERE id=?').run(JSON.stringify(hooks), b.id);
  audit(req, b.workspace_id, user, 'Connected a board to Teams, Slack or a webhook', `${b.name}: ${new URL(String(body.url).trim()).host}`);
  return { ok: true, secret };
});
// A new signing secret (also for connections made before signing existed). The old one stops working at once.
route('POST', '/api/boards/:id/hooks/:hid/secret', ({ req, user, params }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  const hooks = JSON.parse(b.hooks || '[]');
  const h = hooks.find((x) => x.id === params.hid);
  if (!h) fail(404, 'Not found.');
  h.secret = newHookSecret();
  db.prepare('UPDATE boards SET hooks=? WHERE id=?').run(JSON.stringify(hooks), b.id);
  audit(req, b.workspace_id, user, 'Made a new webhook signing secret', `${b.name}: ${new URL(h.url).host}`);
  return { secret: h.secret };
});
route('DELETE', '/api/boards/:id/hooks/:hid', ({ req, user, params }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  db.prepare('UPDATE boards SET hooks=? WHERE id=?').run(JSON.stringify(JSON.parse(b.hooks || '[]').filter((h) => h.id !== params.hid)), b.id);
  audit(req, b.workspace_id, user, 'Removed a board connection', b.name);
  return { ok: true };
});
route('POST', '/api/boards/:id/hooks/:hid/test', async ({ user, params }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  const h = JSON.parse(b.hooks || '[]').find((x) => x.id === params.hid);
  if (!h) fail(404, 'Not found.');
  try { await postHook(h.url, { text: `Test message from ${APP_NAME}: updates from “${b.name}” will appear here.`, link: boardLink(b), event: 'test' }, { secret: h.secret }); }
  catch (e) { fail(502, `The test message didn't go through: ${e.message}`); }
  return { ok: true };
});
route('POST', '/api/boards/:id/inbox', ({ req, user, params }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  const raw = token(24);
  db.prepare('UPDATE boards SET inbox=? WHERE id=?').run(sha256(raw), b.id);
  audit(req, b.workspace_id, user, 'Created a card intake address', b.name);
  return { url: `${publicUrl()}/api/in/${raw}` };
});
route('DELETE', '/api/boards/:id/inbox', ({ req, user, params }) => {
  const b = boardFor(params.id, user);
  needRole(b.workspace_id, user, 'admin');
  db.prepare("UPDATE boards SET inbox='' WHERE id=?").run(b.id);
  audit(req, b.workspace_id, user, 'Turned off a card intake address', b.name);
  return { ok: true };
});

/* AI */
// Checks the hourly limit and the workspace's monthly allowance. Call the returned function once the AI has answered.
function aiAllowance(req, b, user) {
  if (!aiLimit(user.id)) fail(429, 'You have used the AI a lot in the last hour. Try again later.');
  const month = new Date().toISOString().slice(0, 7);
  const cap = aiCap(b.workspace_id);
  const used = (db.prepare('SELECT count FROM ai_usage WHERE workspace_id=? AND month=?').get(b.workspace_id, month) || { count: 0 }).count;
  if (cap && used >= cap) {
    if (used === cap) audit(req, b.workspace_id, user, 'AI allowance used up', '', { cap });
    db.prepare('INSERT INTO ai_usage(workspace_id,month,count) VALUES(?,?,1) ON CONFLICT(workspace_id,month) DO UPDATE SET count=count+0').run(b.workspace_id, month);
    fail(429, `Your workspace has used its ${cap} AI requests for this month. A workspace admin can raise the allowance.`);
  }
  return () => db.prepare('INSERT INTO ai_usage(workspace_id,month,count) VALUES(?,?,1) ON CONFLICT(workspace_id,month) DO UPDATE SET count=count+1').run(b.workspace_id, month);
}
route('POST', '/api/ai', async ({ req, user, body }) => {
  if (!aiEnabled()) fail(503, 'AI is off. Add OPENROUTER_API_KEY or ANTHROPIC_API_KEY to turn it on.');
  const b = boardFor(String(body.boardId || ''), user, 'member');
  const clipStr = (v, n) => String(v == null ? '' : v).slice(0, n);
  // Only the board's own AI tasks: the instructions are written by the server (server/prompts.js), the page sends the text.
  const build = Object.hasOwn(AI_TASKS, String(body.task || '')) ? AI_TASKS[body.task] : null;
  if (!build) fail(400, 'Unknown AI task.');
  const input = body.input && typeof body.input === 'object' ? body.input : {};
  const images = (Array.isArray(body.images) ? body.images : []).slice(0, 1);
  const live = new Set(['todo', 'doing', 'waiting']);
  const ctx = {
    areas: (Array.isArray(b.areas) ? b.areas : []).map((a) => ({ k: clipStr(a.k, 40), n: clipStr(a.n, 60) })),
    members: membersOf(b.workspace_id).map((m) => clipStr(m.name, 60)),
    openCards: build === AI_TASKS.idea ? db.prepare("SELECT data FROM docs WHERE board_id=? AND col='cards'").all(b.id).map((r) => JSON.parse(r.data))
      .filter((c) => live.has(c.status)).map((c) => ({ title: clipStr(c.title, 200), epic: c.type === 'epic' })) : [],
  };
  const counted = aiAllowance(req, b, user);
  const out = await askJson({ prompt: build({ ...input, photo: images.length > 0 }, ctx), images });
  counted();
  return { result: out };
}, { limit: 8_000_000 });

/* Ask about this board: questions answered from the board's cards and history (text built in server/ask.js).
   Anyone who can see the board may ask; the bot only reads. Without AI it answers with search results. */
const ASK_SKIP = new Set('the and for are was were what which who whom whose when where why how does did has have had this that these those with from about into any all our your their there them they you can could should would will been being its it’s it\'s not but yet than then also just only some more most much many very card cards board'.split(' '));
route('POST', '/api/boards/:id/ask', async ({ req, user, params, body }) => {
  const b = boardFor(params.id, user);
  const question = str(body.question, 2000, 'Question').trim();
  if (!question) fail(400, 'Type a question.');
  const rows = db.prepare('SELECT col,id,data,updated_by FROM docs WHERE board_id=? AND col IN (\'cards\',\'moves\')').all(b.id);
  const cards = [], moves = [];
  for (const r of rows) {
    const d = JSON.parse(r.data);
    if (r.col === 'cards') cards.push({ ...d, id: r.id });
    else moves.push({ ...d, id: r.id, by: r.updated_by });
  }
  const byId = new Map(cards.map((c) => [c.id, c]));
  const out = (ids) => [...new Set(ids)].filter((id) => byId.has(id)).slice(0, 12)
    .map((id) => ({ id, title: String(byId.get(id).title || 'Untitled').slice(0, 200), status: byId.get(id).status || '' }));
  // Cards whose words match the question: kept first when the board is too big to send whole, and the answer without AI.
  const words = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])].filter((w) => !ASK_SKIP.has(w)).slice(0, 12);
  const hits = words.length ? [...new Set(db.prepare('SELECT card_id FROM search WHERE search MATCH ? AND board_id=? ORDER BY bm25(search, 5.0, 1.0) LIMIT 80')
    .all(words.map((w) => `"${w}"*`).join(' OR '), b.id).map((r) => r.card_id))] : [];
  if (!aiEnabled()) {
    const found = out(hits);
    return { off: true, answer: found.length ? 'AI isn\'t set up on this server, so here are the cards that match your words.' : 'AI isn\'t set up on this server, and no card matches your words.', cards: found };
  }
  const counted = aiAllowance(req, b, user);
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6)
    .filter((t) => t && typeof t.q === 'string' && typeof t.a === 'string' && t.q.trim() && t.a.trim())
    .map((t) => ({ q: t.q.slice(0, 2000), a: t.a.slice(0, 4000) }));
  const context = boardContext({ board: b, cards, moves, people: membersOf(b.workspace_id), today: localDate(), focus: new Set(hits), max: Number(process.env.ASK_MAX_CHARS) || 200_000 });
  const res = await askBoard({ rules: ASK_RULES, context, history, question, asker: user.name || user.email });
  counted();
  if (res.usage) log('info', 'ask', { board: b.id, input: res.usage.input_tokens, cached: res.usage.cache_read_input_tokens, cacheWrite: res.usage.cache_creation_input_tokens, output: res.usage.output_tokens });
  // Some models name cards in the answer but leave the list empty: link the card titles the answer mentions.
  let ids = res.cards;
  if (!out(ids).length) {
    const text = res.answer.toLowerCase();
    ids = cards.map((c) => ({ id: c.id, at: String(c.title || '').trim().length >= 6 ? text.indexOf(String(c.title).trim().toLowerCase()) : -1 }))
      .filter((c) => c.at >= 0).sort((a, b) => a.at - b.at).map((c) => c.id);
  }
  return { answer: res.answer.slice(0, 8000), cards: out(ids) };
});

/* ---------- card attachments ---------- */
const FILES = filesDir(process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db'));
const fileRow = db.prepare('SELECT * FROM files WHERE id=?');
function dropFile(id) {
  const f = fileRow.get(id);
  if (!f) return null;
  db.prepare('DELETE FROM files WHERE id=?').run(id);
  if (!db.prepare('SELECT 1 FROM files WHERE sha=? LIMIT 1').get(f.sha)) removeBlob(FILES, f.sha);
  return f;
}
function recordFileChange(b, cardId, user, change, list) {
  const row = q.doc.get(b.id, 'cards', cardId);
  if (!row) return null;
  const card = { ...JSON.parse(row.data), files: list(JSON.parse(row.data).files || []) };
  saveDoc(b, 'cards', cardId, card, user, '');
  saveDoc(b, 'moves', newId(), { card: cardId, title: card.title || '', from: card.status, to: card.status, comment: '', changes: change, at: new Date().toISOString(), kind: 'edit' }, user, '');
  return card;
}

route('POST', '/api/boards/:id/cards/:card/files', async ({ req, user, params }) => {
  const b = boardFor(params.id, user, 'member');
  if (!ID_RE.test(params.card) || !q.doc.get(b.id, 'cards', params.card)) fail(404, 'That card no longer exists.');
  const name = cleanName(req.headers['x-file-name']);
  if (blockedName(name)) fail(400, `Program and script files (like .${name.split('.').pop()}) can't be attached, to keep everyone safe. Put it in a .zip if you need to share it.`);
  const declared = Number(req.headers['content-length'] || 0);
  const maxBytes = maxFileMb() * 1048576;
  if (declared > maxBytes) fail(413, `Files can be up to ${maxFileMb()} MB.`);
  const cap = storageLimitMb() * 1048576;
  if (cap) {
    const used = db.prepare('SELECT COALESCE(SUM(size),0) n FROM files WHERE workspace_id=?').get(b.workspace_id).n;
    if (used + declared > cap) fail(413, `This workspace has used its ${storageLimitMb()} MB of file storage. Remove some files or ask whoever runs the app for more space.`);
  }
  if ((JSON.parse(q.doc.get(b.id, 'cards', params.card).data).files || []).length >= 100) fail(400, 'A card can hold up to 100 files.');
  let got;
  try { got = await receive(req, FILES, maxBytes); } catch (e) { if (e.status === 413) fail(413, `Files can be up to ${maxFileMb()} MB.`); throw e; }
  // Check the storage limit again with the real size: an upload doesn't have to say its size up front.
  const unused = () => { if (!db.prepare('SELECT 1 FROM files WHERE sha=? LIMIT 1').get(got.sha)) removeBlob(FILES, got.sha); };
  if (!got.size) { unused(); fail(400, 'That file is empty.'); }
  if (cap && db.prepare('SELECT COALESCE(SUM(size),0) n FROM files WHERE workspace_id=?').get(b.workspace_id).n + got.size > cap) {
    unused();
    fail(413, `This workspace has used its ${storageLimitMb()} MB of file storage. Remove some files or ask whoever runs the app for more space.`);
  }
  const id = newId();
  db.prepare('INSERT INTO files(id,board_id,card_id,workspace_id,name,size,sha,created_at,created_by) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(id, b.id, params.card, b.workspace_id, name, got.size, got.sha, Date.now(), user.id);
  // A file with the same name as one on the card is a new version: it shows in its place, the earlier ones stay
  // (marked old) so they can still be opened.
  const sameName = (JSON.parse(q.doc.get(b.id, 'cards', params.card).data).files || []).filter((x) => x && x.name === name).length;
  const meta = { id, name, size: got.size, img: isImage(name), at: new Date().toISOString(), by: user.id, ...(sameName ? { v: sameName + 1 } : {}) };
  const change = sameName ? `Attached version ${sameName + 1} of ${name}` : `Attached ${name}`;
  if (!recordFileChange(b, params.card, user, change, (list) => [...list.map((x) => (x && x.name === name && !x.old ? { ...x, old: true } : x)), meta])) { dropFile(id); fail(404, 'That card no longer exists.'); }
  return { status: 201, body: { file: meta } };
}, { upload: true });

route('GET', '/api/files/:fid', ({ user, params, query, res }) => {
  const f = fileRow.get(params.fid);
  if (!f) fail(404, 'That file has been removed.');
  boardFor(f.board_id, user);
  const { type, inline } = serveType(f.name);
  const show = inline && query.get('inline') === '1';
  const ascii = f.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
  const stream = createReadStream(blobPath(FILES, f.sha));
  stream.on('error', () => { if (!res.headersSent) send(res, 404, { error: 'That file is missing from the server.' }); else res.end(); });
  stream.on('open', () => {
    res.writeHead(200, {
      'content-type': type,
      'content-length': f.size,
      'content-disposition': `${show ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      'cache-control': 'private, max-age=86400',
      'content-security-policy': type === 'application/pdf' ? "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" : "sandbox; default-src 'none'; img-src 'self' data:",
    });
    stream.pipe(res);
  });
  return { stream: true };
});

route('DELETE', '/api/files/:fid', ({ user, params }) => {
  const f = fileRow.get(params.fid);
  if (!f) fail(404, 'That file has been removed.');
  const b = boardFor(f.board_id, user, 'member');
  dropFile(f.id);
  recordFileChange(b, f.card_id, user, `Removed ${f.name}`, (list) => {
    const rest = list.filter((x) => x.id !== f.id);
    // Removing the newest version brings back the one before it.
    const same = rest.filter((x) => x && x.name === f.name);
    if (same.length && !same.some((x) => !x.old)) { const last = same[same.length - 1]; return rest.map((x) => (x === last ? { ...x, old: false } : x)); }
    return rest;
  });
  return { ok: true };
});

/* ---------- admin: usage, invite links and the audit log ---------- */
route('GET', '/api/workspaces/:ws/admin', ({ user, params }) => {
  needRole(params.ws, user, 'admin');
  const month = new Date().toISOString().slice(0, 7);
  const roles = Object.fromEntries(db.prepare('SELECT role, COUNT(*) n FROM members WHERE workspace_id=? GROUP BY role').all(params.ws).map((r) => [r.role, r.n]));
  const w = db.prepare('SELECT ai_limit,require_sso,scim_hash FROM workspaces WHERE id=?').get(params.ws);
  return {
    requireSso: Boolean(w.require_sso),
    signedInWithSso: user.via === 'sso',
    scim: { on: Boolean(w.scim_hash), url: `${publicUrl()}/api/scim/v2`, people: db.prepare('SELECT COUNT(*) n FROM scim_users WHERE workspace_id=? AND active=1').get(params.ws).n },
    roles,
    boards: db.prepare('SELECT COUNT(*) n FROM boards WHERE workspace_id=? AND archived=0').get(params.ws).n,
    ai: { enabled: aiEnabled(), used: (db.prepare('SELECT count FROM ai_usage WHERE workspace_id=? AND month=?').get(params.ws, month) || { count: 0 }).count, limit: w.ai_limit, serverDefault: Number(process.env.AI_MONTHLY_LIMIT || 0), month },
    invites: db.prepare('SELECT hint,role,created_at,expires_at FROM invites WHERE workspace_id=? AND expires_at>? ORDER BY created_at DESC').all(params.ws, Date.now()),
    sso: Boolean(ssoConfig()),
    email: emailEnabled(),
    slack: slackEnabled(),
    backups: backupInfo(),
    storage: { used: db.prepare('SELECT COALESCE(SUM(size),0) n FROM files WHERE workspace_id=?').get(params.ws).n, limitMb: storageLimitMb(), maxFileMb: maxFileMb() },
  };
});
route('GET', '/api/workspaces/:ws/audit', ({ user, params, query, res }) => {
  needRole(params.ws, user, 'admin');
  const days = Math.min(3650, Math.max(1, Number(query.get('days')) || 90));
  const rows = db.prepare('SELECT at,user_name,action,target,detail,ip FROM audit WHERE workspace_id=? AND at>? ORDER BY at DESC LIMIT 20000').all(params.ws, Date.now() - days * 864e5);
  if (query.get('format') !== 'csv') return { rows: rows.slice(0, 300), total: rows.length };
  // Quote every cell, and stop spreadsheet apps from treating text as a formula.
  const cell = (v) => { let t = String(v ?? ''); if (/^[=+\-@\t\r]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
  const csv = ['Time (UTC),Person,Action,Target,Details,IP address', ...rows.map((r) => [new Date(r.at).toISOString(), r.user_name, r.action, r.target, r.detail || '', r.ip].map(cell).join(','))].join('\r\n');
  res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"`, 'cache-control': 'no-store' });
  res.end('﻿' + csv);
  return { stream: true };
});

/* ---------- scheduled database backups ---------- */
const DB_FILE = process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db');
const backupDir = () => process.env.BACKUP_DIR || (DB_FILE === ':memory:' ? '' : join(dirname(DB_FILE), 'backups'));
export function runBackup() {
  const dir = backupDir();
  if (!dir) return '';
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `taskboard-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  backupBlobs(FILES, join(dir, 'files'));
  const keep = Math.max(1, Number(process.env.BACKUP_KEEP || 14));
  const all = readdirSync(dir).filter((f) => /^taskboard-.*\.db$/.test(f)).sort();
  for (const f of all.slice(0, Math.max(0, all.length - keep))) unlinkSync(join(dir, f));
  pruneBackupFiles(dir);
  return file;
}
// A file deleted from the app stays in the backup folder while any kept backup still lists it (so restoring that
// backup brings it back), then goes. If a backup can't be read, nothing is removed.
function pruneBackupFiles(dir) {
  const used = new Set(db.prepare('SELECT sha FROM files').all().map((r) => r.sha));
  for (const f of readdirSync(dir).filter((x) => /^taskboard-.*\.db$/.test(x))) {
    let old;
    try {
      old = new DatabaseSync(join(dir, f), { readOnly: true });
      for (const r of old.prepare('SELECT sha FROM files').all()) used.add(r.sha);
    } catch (e) {
      log('warn', 'backup files kept: a backup could not be read', { file: f, error: String(e.message || e) });
      return 0;
    } finally { try { old && old.close(); } catch {} }
  }
  return pruneBlobs(join(dir, 'files'), used);
}
/* ---------- status for monitoring tools: GET /api/status with "Authorization: Bearer <STATUS_TOKEN>" ---------- */
export function serverStatus() {
  const count = (t) => db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n;
  const dbFile = process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db');
  let dbMb = 0;
  try { dbMb = Math.round((statSync(dbFile).size + (existsSync(dbFile + '-wal') ? statSync(dbFile + '-wal').size : 0)) / 1e5) / 10; } catch {}
  const live = [...streams.values()].reduce((n, s) => n + s.size, 0);
  const qc = queue.counts();
  return {
    ok: true, version: VERSION, node: process.version, uptimeSeconds: Math.round((Date.now() - STARTED) / 1000),
    memoryMb: Math.round(process.memoryUsage().rss / 1e5) / 10, databaseMb: dbMb,
    counts: { users: count('users'), workspaces: count('workspaces'), boards: db.prepare('SELECT COUNT(*) n FROM boards WHERE archived=0').get().n, liveConnections: live },
    queue: { waiting: qc.waiting, failed: qc.failed, oldestWaitingSeconds: qc.oldestWaiting ? Math.round((Date.now() - qc.oldestWaiting) / 1000) : 0 },
    email: emailEnabled(), slack: slackEnabled(), ai: aiEnabled(), sso: Boolean(ssoConfig()), backups: backupInfo(),
  };
}
route('GET', '/api/status', ({ req }) => {
  const want = process.env.STATUS_TOKEN || '';
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  // Off unless STATUS_TOKEN is set (at least 16 characters); a wrong token looks the same as no such page.
  if (want.length < 16 || got.length !== want.length || !timingSafeEqual(Buffer.from(got), Buffer.from(want))) fail(404, 'Not found.');
  return serverStatus();
}, { public: true });

/* ---------- server health in the app, for the people who run this server ---------- */
// SERVER_ADMINS lists their emails. Without it, the first account ever made counts (on an invite-only server, the person who set it up).
export function isServerAdmin(user) {
  const list = String(process.env.SERVER_ADMINS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list.length) return list.includes(String(user.email || '').toLowerCase());
  const first = db.prepare('SELECT id FROM users ORDER BY created_at, rowid LIMIT 1').get();
  return Boolean(first && first.id === user.id);
}
const needServerAdmin = (user) => { if (!isServerAdmin(user)) fail(404, 'Not found.'); };
route('GET', '/api/server/health', ({ user }) => {
  needServerAdmin(user);
  const failed = db.prepare("SELECT id, kind, tries, last_error AS error, created_at AS at FROM jobs WHERE status='failed' ORDER BY id DESC LIMIT 20").all()
    .map((j) => ({ ...j, error: String(j.error || '').slice(0, 300) }));
  return { ...serverStatus(), aiLabel: aiLabel(), failed };
});
route('POST', '/api/server/retry', ({ req, user }) => {
  needServerAdmin(user);
  const r = db.prepare("UPDATE jobs SET status='waiting', tries=0, next_at=? WHERE status='failed'").run(Date.now());
  if (r.changes) {
    audit(req, '*', user, 'Sent failed messages again', String(r.changes));
    queue.tick(Date.now()).catch(logErr);
  }
  return { retried: r.changes };
});

function backupInfo() {
  const dir = backupDir();
  const every = Number(process.env.BACKUP_EVERY_HOURS ?? 24);
  if (!dir || !every) return { on: false };
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /^taskboard-.*\.db$/.test(f)).sort() : [];
  return { on: true, every, keep: Number(process.env.BACKUP_KEEP || 14), count: files.length, latest: files.length ? files[files.length - 1] : '' };
}

/* ---------- sign in with a work account ---------- */
const redirectUri = () => `${publicUrl()}/api/auth/sso/callback`;
route('GET', '/api/auth/sso/start', async ({ query, res }) => {
  const cfg = ssoConfig();
  if (!cfg) fail(404, 'Not found.');
  const url = await ssoStart(cfg, redirectUri(), { invite: String(query.get('invite') || '').slice(0, 64), next: localPath(query.get('next') || '/') });
  res.writeHead(302, { location: url, 'cache-control': 'no-store' });
  res.end();
  return { stream: true };
}, { public: true });
route('GET', '/api/auth/sso/callback', async ({ req, query, res }) => {
  const cfg = ssoConfig();
  if (!cfg) fail(404, 'Not found.');
  const back = (msg) => { res.writeHead(302, { location: `/?sso_error=${encodeURIComponent(msg)}` }); res.end(); return { stream: true }; };
  if (query.get('error')) return back(`Sign-in was cancelled or refused (${String(query.get('error')).slice(0, 60)}).`);
  let who;
  try { who = await ssoFinish(cfg, redirectUri(), { code: query.get('code'), state: query.get('state') }); } catch (e) { return back(e.message); }
  let u = db.prepare('SELECT * FROM users WHERE sso_sub=?').get(who.sub);
  if (!u) {
    // Joining a work account to an existing account by email is only safe when the email is known to be theirs.
    u = q.userByEmail.get(who.email);
    if (u && !who.trusted) return back(`There is already an account for ${who.email}. Sign in with its password instead.`);
  }
  const invite = who.extra.invite ? (() => { try { return inviteRow(who.extra.invite); } catch { return null; } })() : null;
  const firstRun = !db.prepare('SELECT 1 FROM users LIMIT 1').get();
  if (!u) {
    const autoWs = cfg.workspace && db.prepare('SELECT id FROM workspaces WHERE id=?').get(cfg.workspace) ? cfg.workspace : '';
    if (!invite && !autoWs && !firstRun && signupMode() !== 'open') return back('There is no account for ' + who.email + ' yet. Ask a teammate for an invite link, then sign in from it.');
    const id = newId();
    const now = Date.now();
    tx(db, () => {
      db.prepare('INSERT INTO users(id,email,name,pass,created_at,sso_sub) VALUES(?,?,?,?,?,?)').run(id, who.email, who.name, '', now, who.sub);
      if (invite) db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(invite.workspace_id, id, invite.role, now);
      else if (autoWs) db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(autoWs, id, 'member', now);
      else {
        const wsId = newId();
        db.prepare('INSERT INTO workspaces(id,name,created_at) VALUES(?,?,?)').run(wsId, `${who.name.split(' ')[0]}'s team`, now);
        db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(wsId, id, 'owner', now);
        createBoard(wsId, id, 'Team board', TEMPLATES.team);
      }
    });
    u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
    audit(req, '*', u, 'Joined with a work account', who.email);
  } else {
    if (!u.sso_sub) db.prepare('UPDATE users SET sso_sub=? WHERE id=?').run(who.sub, u.id);
    if (invite && !roleIn(invite.workspace_id, u.id)) {
      db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(invite.workspace_id, u.id, invite.role, Date.now());
      audit(req, invite.workspace_id, u, 'Joined with an invite link', u.email, { role: invite.role });
    }
  }
  audit(req, '*', u, 'Signed in with a work account', who.email);
  const raw = createSession(db, u.id, sessMeta(req, 'sso'));
  res.writeHead(302, { location: localPath(who.extra.next || '/'), 'set-cookie': sessionCookie(raw, secureReq(req)), 'cache-control': 'no-store' });
  res.end();
  return { stream: true };
}, { public: true });

/* ---------- static files ---------- */
// Pages may only talk to this server, load fonts from Google Fonts, and can't be framed by other sites.
const PAGE_CSP = [
  "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com", "img-src 'self' data: blob:", "connect-src 'self'", "frame-src 'self' blob:",
  "worker-src 'self'", "manifest-src 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
async function serveStatic(req, res, path) {
  let file = path === '/' ? '/index.html' : path;
  if (/^\/b\/[A-Za-z0-9_-]+\/?$/.test(path)) file = '/app.html';
  if (/^\/(join|reset)\/[A-Za-z0-9_-]+\/?$/.test(path)) file = '/index.html';
  const full = normalize(join(PUBLIC, file));
  if (!full.startsWith(PUBLIC)) return false;
  try {
    const s = await stat(full);
    if (!s.isFile()) return false;
    const data = await readFile(full);
    res.writeHead(200, {
      ...(extname(full) === '.html' ? { 'content-security-policy': PAGE_CSP } : {}),
      'content-type': TYPES[extname(full)] || 'application/octet-stream',
      'cache-control': extname(full) === '.html' || file === '/sw.js' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

/* ---------- server ---------- */
// A reference for each request: sent back in x-request-id and shown with server errors, so a person can quote it
// and support can find the matching log line. A proxy's own x-request-id is kept.
const requestId = (req) => { const h = String(req.headers['x-request-id'] || ''); return /^[\w.-]{6,64}$/.test(h) ? h : randomBytes(6).toString('hex'); };
const scim = scimHandler({ db, newId, sha256, audit, cutOff, publicUrl, ipOf, failLimiter, log });
export const server = http.createServer(async (req, res) => {
  const rid = requestId(req);
  const t0 = Date.now();
  res.setHeader('x-request-id', rid);
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  if (secureReq(req)) res.setHeader('strict-transport-security', 'max-age=15552000');
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  if (process.env.LOG_REQUESTS === '1') res.on('finish', () => log('info', 'request', { rid, method: req.method, path, status: res.statusCode, ms: Date.now() - t0 }));
  try {
    // Health checks for load balancers and monitors: /healthz = the process answers; /readyz = it can also use its database.
    if (path === '/healthz') return send(res, 200, { ok: true });
    if (path === '/readyz') {
      try { db.prepare('SELECT 1').get(); return send(res, 200, { ok: true }); } catch { return send(res, 503, { ok: false, error: 'The database is not available.' }); }
    }
    // SCIM from an identity provider: its own sign-in (a workspace secret), body type and error format.
    if (path === '/api/scim/v2' || path.startsWith('/api/scim/v2/')) return await scim(req, res, path, url);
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
    if (req.method !== 'GET' && !r.opts.anyBody) {
      if (r.opts.upload) { if (req.headers['x-requested-with'] !== 'taskboard') fail(403, 'Upload blocked.'); }
      else if (!String(req.headers['content-type'] || '').startsWith('application/json')) fail(415, 'Send JSON.');
      const origin = req.headers.origin;
      if (origin && new URL(origin).host !== req.headers.host) fail(403, 'Cross-site request blocked.');
    }
    let user = sessionUser(db, readCookie(req, COOKIE));
    // Scripts sign in with a personal API token: "Authorization: Bearer tb_…" (other bearer secrets are left to their routes).
    const bearer = /^Bearer\s+(tb_\S+)$/i.exec(String(req.headers.authorization || ''));
    if (!user && bearer) {
      user = tokenUser(db, bearer[1]);
      if (!user) fail(401, 'That API token is not valid, or it has expired or been removed.');
      // A token works the boards; it can't sign in, change the account or make more tokens.
      if (path.startsWith('/api/auth/') || path.startsWith('/api/me/') || (path === '/api/me' && req.method !== 'GET') || path.startsWith('/api/server/')) fail(403, 'Sign in to do that. API tokens can\'t change accounts.');
      if (user.tokenRead && req.method !== 'GET') fail(403, 'This API token can only read. Make one that can also change things.');
    }
    if (!r.opts.public && !user) fail(401, 'Please sign in.');
    const body = req.method === 'GET' || r.opts.upload ? {} : await readBody(req, r.opts.limit || 2_000_000, Boolean(r.opts.anyBody));
    const src = String(req.headers['x-client-id'] || '').slice(0, 40);
    const out = await r.handler({ req, res, user, params, body, src, query: url.searchParams });
    if (out && out.stream) return;
    if (out && (out.status || out.headers) && 'body' in out) return send(res, out.status || 200, out.body, out.headers);
    send(res, 200, out);
  } catch (e) {
    const status = e.status || 500;
    const unexpected = status >= 500 && !e.status;
    if (status >= 500) log('error', e.message || String(e), { rid, method: req.method, path, status, stack: unexpected ? e.stack : undefined });
    if (!res.headersSent) send(res, status, { error: unexpected ? `Something went wrong on the server. If it keeps happening, quote reference ${rid}.` : e.message, ...(status >= 500 ? { ref: rid } : {}) });
    else res.end();
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  setInterval(() => { runDigests().catch(logErr); try { runDueAlerts(); } catch (e) { logErr(e); } }, 60_000).unref();
  queue.start();
  const every = Number(process.env.BACKUP_EVERY_HOURS ?? 24);
  if (every > 0 && backupDir()) {
    const backup = () => { try { console.log('[backup]', runBackup()); } catch (e) { console.error('[backup] failed:', e.message); } };
    setTimeout(backup, 60_000).unref();
    setInterval(backup, every * 3600_000).unref();
  }
  server.listen(PORT, () => console.log(`${APP_NAME} running on http://localhost:${PORT} (sign-up: ${signupMode()}, AI: ${aiLabel()}, email: ${emailEnabled() ? process.env.EMAIL_PROVIDER : 'off'})`));
}
