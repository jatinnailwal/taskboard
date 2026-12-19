// Passwords (scrypt), session cookies and a small login rate limiter.
import { scryptSync, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const SESSION_DAYS = 30;
export const COOKIE = 'tb_session';

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const newId = () => randomBytes(12).toString('base64url');

export function hashPassword(pw) {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function checkPassword(pw, stored) {
  const [kind, salt, hash] = String(stored).split('$');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const want = Buffer.from(hash, 'base64');
  const got = scryptSync(pw, Buffer.from(salt, 'base64'), want.length, { N: 16384, r: 8, p: 1 });
  return want.length === got.length && timingSafeEqual(want, got);
}

// meta: { ua, ip, via } for the "Signed-in devices" list (via is password, sso or reset).
export function createSession(db, userId, meta = {}) {
  const raw = token();
  const now = Date.now();
  db.prepare('INSERT INTO sessions(token,user_id,created_at,expires_at,ua,ip,via,seen_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(sha256(raw), userId, now, now + SESSION_DAYS * 864e5, String(meta.ua || '').slice(0, 300), String(meta.ip || '').slice(0, 60), String(meta.via || ''), now);
  return raw;
}

export function sessionUser(db, raw) {
  if (!raw) return null;
  const hash = sha256(raw);
  const row = db.prepare(`SELECT u.id,u.email,u.name,u.lang,u.tz,u.digest,u.digest_time,u.alerts,u.slack,s.expires_at,s.seen_at,s.via FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=?`).get(hash);
  if (!row || row.expires_at < Date.now()) return null;
  // When each device was last used, to the nearest few minutes (so it isn't a write on every request).
  if (Date.now() - row.seen_at > 5 * 60_000) db.prepare('UPDATE sessions SET seen_at=? WHERE token=?').run(Date.now(), hash);
  return { id: row.id, email: row.email, name: row.name, lang: row.lang, tz: row.tz, digest: Boolean(row.digest), digestTime: row.digest_time, alerts: Boolean(row.alerts), slack: Boolean(row.slack), via: row.via || 'password' };
}

// Personal API tokens: "Authorization: Bearer tb_…". Only the SHA-256 is stored; the token is shown once.
export const newApiToken = () => 'tb_' + token(30);
export function tokenUser(db, raw) {
  if (!/^tb_[A-Za-z0-9_-]{20,80}$/.test(String(raw || ''))) return null;
  const hash = sha256(raw);
  const row = db.prepare(`SELECT u.id,u.email,u.name,u.lang,u.tz,u.digest,u.digest_time,u.alerts,u.slack,t.id tid,t.read_only,t.sso,t.expires_at,t.used_at FROM api_tokens t JOIN users u ON u.id=t.user_id WHERE t.hash=?`).get(hash);
  if (!row || (row.expires_at && row.expires_at < Date.now())) return null;
  if (Date.now() - row.used_at > 5 * 60_000) db.prepare('UPDATE api_tokens SET used_at=? WHERE id=?').run(Date.now(), row.tid);
  return { id: row.id, email: row.email, name: row.name, lang: row.lang, tz: row.tz, digest: Boolean(row.digest), digestTime: row.digest_time, alerts: Boolean(row.alerts), slack: Boolean(row.slack),
    via: 'token', tokenId: row.tid, tokenRead: Boolean(row.read_only), tokenSso: Boolean(row.sso) };
}

export function endSession(db, raw) {
  if (raw) db.prepare('DELETE FROM sessions WHERE token=?').run(sha256(raw));
}

export function sessionCookie(raw, secure, clear = false) {
  const parts = [`${COOKIE}=${clear ? '' : raw}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  parts.push(clear ? 'Max-Age=0' : `Max-Age=${SESSION_DAYS * 86400}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function readCookie(req, name) {
  const h = req.headers.cookie || '';
  for (const part of h.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

// At most `max` attempts per key in a sliding window. A refused attempt isn't counted, so trying again
// while refused doesn't push the wait further out.
export function limiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const now = Date.now();
    const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(now);
    hits.set(key, list);
    return true;
  };
}

// Counts only failures (wrong passwords). `wait(key)` is the milliseconds until the key may try again
// (0 = now); `fail(key)` records a failure; `clear(key)` forgets them, after a successful sign-in.
export function failLimiter(max, windowMs) {
  const hits = new Map();
  const live = (key, now) => (hits.get(key) || []).filter((t) => now - t < windowMs);
  return {
    wait(key) {
      const now = Date.now();
      const list = live(key, now);
      return list.length >= max ? list[list.length - max] + windowMs - now : 0;
    },
    fail(key) {
      const now = Date.now();
      const list = live(key, now);
      list.push(now);
      hits.set(key, list);
      if (hits.size > 5000) for (const [k] of hits) if (!live(k, now).length) hits.delete(k);
    },
    clear(key) { hits.delete(key); },
  };
}
