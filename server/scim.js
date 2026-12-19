// SCIM 2.0 (RFC 7643/7644): lets a company's identity provider (Okta, Microsoft Entra ID and others) add people
// to a workspace, keep their names up to date, and switch them off when they leave. Users only; no groups.
// Each workspace has its own secret ("Bearer scim_…", made on the admin page); only its SHA-256 is stored.
// Base address: <PUBLIC_URL>/api/scim/v2

const USER = 'urn:ietf:params:scim:schemas:core:2.0:User';
const LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ACTOR = { id: null, name: 'Identity provider (SCIM)' };

class ScimError extends Error {
  constructor(status, detail, scimType) { super(detail); this.status = status; this.scimType = scimType; }
}
const no = (status, detail, scimType) => { throw new ScimError(status, detail, scimType); };

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/scim+json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > 1_000_000) no(413, 'The request is too large.');
    parts.push(c);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { no(400, 'The request is not valid JSON.', 'invalidSyntax'); }
}

// "True"/"False" strings are what Microsoft Entra sends for active.
const bool = (v) => (typeof v === 'string' ? v.toLowerCase() === 'true' : Boolean(v));
const nameFrom = (b, fallback) => {
  const n = b && typeof b.name === 'object' && b.name ? b.name : {};
  const v = n.formatted || [n.givenName, n.familyName].filter(Boolean).join(' ') || b.displayName || fallback;
  return String(v || '').trim().slice(0, 60);
};

export function scimHandler({ db, newId, sha256, audit, cutOff, publicUrl, ipOf, failLimiter, log }) {
  const misses = failLimiter(20, 15 * 60_000);
  const base = () => `${publicUrl()}/api/scim/v2`;
  const userById = db.prepare('SELECT id,email,name FROM users WHERE id=?');
  const userByEmail = db.prepare('SELECT id,email,name FROM users WHERE email=?');
  const link = db.prepare('SELECT * FROM scim_users WHERE workspace_id=? AND user_id=?');
  const roleOf = db.prepare('SELECT role FROM members WHERE workspace_id=? AND user_id=?');

  // Everyone this workspace's SCIM can see: its members, and people it switched off.
  const inScope = (ws, uid) => Boolean(roleOf.get(ws, uid) || link.get(ws, uid));
  const resource = (ws, u) => {
    const l = link.get(ws, u.id);
    return {
      schemas: [USER],
      id: u.id,
      ...(l && l.external_id ? { externalId: l.external_id } : {}),
      userName: u.email,
      name: { formatted: u.name },
      displayName: u.name,
      emails: [{ value: u.email, type: 'work', primary: true }],
      active: Boolean(roleOf.get(ws, u.id)),
      meta: { resourceType: 'User', location: `${base()}/Users/${u.id}` },
    };
  };

  function setActive(req, ws, u, on) {
    const role = (roleOf.get(ws, u.id) || {}).role || '';
    if (on && !role) {
      db.prepare('INSERT INTO members(workspace_id,user_id,role,joined_at) VALUES(?,?,?,?)').run(ws, u.id, 'member', Date.now());
      audit(req, ws, ACTOR, 'Added by the identity provider', u.email);
    }
    if (!on && role) {
      if (role === 'owner') no(400, 'The workspace owner can\'t be switched off from the identity provider. Make someone else the owner first.', 'mutability');
      db.prepare('DELETE FROM members WHERE workspace_id=? AND user_id=?').run(ws, u.id);
      cutOff(ws, u.id);
      // Not in any workspace any more: signed out everywhere, and their API tokens stop working.
      if (!db.prepare('SELECT 1 FROM members WHERE user_id=? LIMIT 1').get(u.id)) {
        db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
        db.prepare('DELETE FROM api_tokens WHERE user_id=?').run(u.id);
      }
      audit(req, ws, ACTOR, 'Switched off by the identity provider', u.email);
    }
    db.prepare('UPDATE scim_users SET active=? WHERE workspace_id=? AND user_id=?').run(on ? 1 : 0, ws, u.id);
  }

  function rename(req, ws, u, name) {
    if (name && name !== u.name) {
      db.prepare('UPDATE users SET name=? WHERE id=?').run(name, u.id);
      audit(req, ws, ACTOR, 'Name changed by the identity provider', u.email, { name });
    }
  }

  function reEmail(req, ws, u, email) {
    email = String(email || '').trim().toLowerCase();
    if (!email || email === u.email) return;
    if (!EMAIL_RE.test(email)) no(400, 'userName must be an email address.', 'invalidValue');
    if (userByEmail.get(email)) no(409, 'Another account already uses that email address.', 'uniqueness');
    db.prepare('UPDATE users SET email=? WHERE id=?').run(email, u.id);
    audit(req, ws, ACTOR, 'Email changed by the identity provider', u.email, { email });
  }

  const setExternal = (ws, uid, v) => { if (v !== undefined) db.prepare('UPDATE scim_users SET external_id=? WHERE workspace_id=? AND user_id=?').run(String(v || '').slice(0, 200), ws, uid); };

  // userName eq "x", externalId eq "x", emails.value eq "x", or emails[value eq "x"]
  function matchFilter(filter) {
    if (!filter) return () => true;
    const m = /^\s*(userName|externalId|emails(?:\.value|\[type eq "work"\]\.value)?|id)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter)
      || /^\s*emails\[\s*value\s+eq\s+"((?:[^"\\]|\\.)*)"\s*\]\s*$/i.exec(filter);
    if (!m) no(400, 'Only "eq" filters on userName, externalId, emails or id are supported.', 'invalidFilter');
    const [field, value] = m.length === 3 ? [m[1].toLowerCase(), m[2]] : ['emails', m[1]];
    const v = value.replace(/\\(.)/g, '$1').toLowerCase();
    return (r) => (field === 'externalid' ? String(r.externalId || '').toLowerCase() === v : field === 'id' ? r.id.toLowerCase() === v : r.userName.toLowerCase() === v);
  }

  const routes = {
    ServiceProviderConfig: () => ({
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
      documentationUri: `${publicUrl()}/`,
      patch: { supported: true }, bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 200 }, changePassword: { supported: false }, sort: { supported: false }, etag: { supported: false },
      authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'The SCIM secret from the workspace admin page.', primary: true }],
    }),
    ResourceTypes: () => ({ schemas: [LIST], totalResults: 1, startIndex: 1, itemsPerPage: 1, Resources: [{ schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: USER, meta: { resourceType: 'ResourceType', location: `${base()}/ResourceTypes/User` } }] }),
    Schemas: () => ({ schemas: [LIST], totalResults: 1, startIndex: 1, itemsPerPage: 1, Resources: [{ id: USER, name: 'User', description: 'A person in the workspace', attributes: [
      { name: 'userName', type: 'string', required: true, uniqueness: 'server', caseExact: false, mutability: 'readWrite', returned: 'default', multiValued: false },
      { name: 'displayName', type: 'string', required: false, mutability: 'readWrite', returned: 'default', multiValued: false },
      { name: 'active', type: 'boolean', required: false, mutability: 'readWrite', returned: 'default', multiValued: false },
    ] }] }),
  };

  async function users(req, res, ws, id, url) {
    if (id && !ID_RE.test(id)) no(404, 'No such user.');
    const u = id ? userById.get(id) : null;
    if (id && (!u || !inScope(ws, id))) no(404, 'No such user.');

    if (req.method === 'GET' && !id) {
      const ids = db.prepare('SELECT user_id FROM members WHERE workspace_id=? UNION SELECT user_id FROM scim_users WHERE workspace_id=?').all(ws, ws).map((r) => r.user_id);
      const keep = matchFilter(url.searchParams.get('filter'));
      const all = ids.map((x) => userById.get(x)).filter(Boolean).sort((a, b) => a.email.localeCompare(b.email)).map((x) => resource(ws, x)).filter(keep);
      const start = Math.max(1, parseInt(url.searchParams.get('startIndex'), 10) || 1);
      const count = Math.min(200, Math.max(0, parseInt(url.searchParams.get('count') ?? '100', 10) || 0));
      const page = all.slice(start - 1, start - 1 + count);
      return send(res, 200, { schemas: [LIST], totalResults: all.length, startIndex: start, itemsPerPage: page.length, Resources: page });
    }
    if (req.method === 'GET') return send(res, 200, resource(ws, u));

    if (req.method === 'POST' && !id) {
      const b = await readJson(req);
      const email = String(b.userName || (Array.isArray(b.emails) && b.emails[0] && b.emails[0].value) || '').trim().toLowerCase();
      if (!EMAIL_RE.test(email)) no(400, 'userName must be an email address.', 'invalidValue');
      const active = b.active === undefined ? true : bool(b.active);
      let person = userByEmail.get(email);
      if (person && link.get(ws, person.id)) no(409, 'This person is already managed by the identity provider in this workspace.', 'uniqueness');
      if (!person) {
        // No password: they sign in with their work account (or can set one with "Forgot your password?").
        const uid = newId();
        db.prepare('INSERT INTO users(id,email,name,pass,created_at) VALUES(?,?,?,?,?)').run(uid, email, nameFrom(b, email.split('@')[0]) || email, '', Date.now());
        person = userById.get(uid);
        audit(req, ws, ACTOR, 'Account made by the identity provider', email);
      } else rename(req, ws, person, nameFrom(b, ''));
      db.prepare('INSERT INTO scim_users(workspace_id,user_id,external_id,active) VALUES(?,?,?,?)').run(ws, person.id, String(b.externalId || '').slice(0, 200), active ? 1 : 0);
      setActive(req, ws, person, active);
      return send(res, 201, resource(ws, userById.get(person.id)));
    }

    if (!id) no(405, 'Not allowed here.');
    if (!link.get(ws, id)) db.prepare('INSERT INTO scim_users(workspace_id,user_id,external_id,active) VALUES(?,?,?,1)').run(ws, id, '');

    if (req.method === 'PUT') {
      const b = await readJson(req);
      if (b.userName) reEmail(req, ws, u, b.userName);
      rename(req, ws, u, nameFrom(b, ''));
      setExternal(ws, id, b.externalId);
      if (b.active !== undefined) setActive(req, ws, u, bool(b.active));
      return send(res, 200, resource(ws, userById.get(id)));
    }

    if (req.method === 'PATCH') {
      const b = await readJson(req);
      if (!Array.isArray(b.Operations)) no(400, 'A PATCH needs an Operations list.', 'invalidSyntax');
      for (const op of b.Operations) {
        const kind = String(op && op.op || '').toLowerCase();
        if (!['add', 'replace', 'remove'].includes(kind)) no(400, 'Each operation must be add, replace or remove.', 'invalidSyntax');
        const path = String(op.path || '');
        const value = op.value;
        const now = userById.get(id);
        // Without a path the value is an object of attributes; with one, it's the attribute's new value.
        const attrs = path ? { [path]: value } : (value && typeof value === 'object' ? value : {});
        for (const [k, v] of Object.entries(attrs)) {
          const key = k.toLowerCase();
          if (key === 'active') setActive(req, ws, now, kind === 'remove' ? false : bool(v));
          else if (key === 'username' || key === 'emails[type eq "work"].value' || key === 'emails') reEmail(req, ws, now, Array.isArray(v) ? (v[0] || {}).value : v);
          else if (key === 'externalid') setExternal(ws, id, kind === 'remove' ? '' : v);
          else if (key === 'displayname' || key === 'name.formatted') rename(req, ws, now, String(v || '').trim().slice(0, 60));
          else if (key === 'name' && v && typeof v === 'object') rename(req, ws, now, nameFrom({ name: v }, ''));
          else if (key === 'name.givenname' || key === 'name.familyname') {
            const [first, ...rest] = String(now.name || '').split(' ');
            rename(req, ws, now, (key === 'name.givenname' ? [v, rest.join(' ')] : [first, v]).filter(Boolean).join(' ').trim().slice(0, 60));
          }
          // Anything else (titles, phone numbers…) isn't kept by this app and is ignored.
        }
      }
      return send(res, 200, resource(ws, userById.get(id)));
    }

    if (req.method === 'DELETE') {
      setActive(req, ws, u, false);
      db.prepare('DELETE FROM scim_users WHERE workspace_id=? AND user_id=?').run(ws, id);
      res.writeHead(204); return res.end();
    }
    no(405, 'Not allowed here.');
  }

  return async function scim(req, res, path, url) {
    try {
      const ip = ipOf(req);
      const wait = misses.wait(ip);
      if (wait) no(429, 'Too many wrong SCIM secrets from this address. Try again later.');
      const m = /^Bearer\s+(scim_[A-Za-z0-9_-]{20,80})$/i.exec(String(req.headers.authorization || ''));
      const w = m ? db.prepare('SELECT id FROM workspaces WHERE scim_hash=?').get(sha256(m[1])) : null;
      if (!w) { misses.fail(ip); no(401, 'The SCIM secret is missing or wrong. Make a new one on the workspace admin page.'); }
      const rest = path.slice('/api/scim/v2'.length).replace(/\/+$/, '');
      const [, kind, id] = rest.split('/');
      if (routes[kind] && req.method === 'GET') return send(res, 200, routes[kind]());
      if (kind === 'Users') return await users(req, res, w.id, id ? decodeURIComponent(id) : '', url);
      if (kind === 'Groups') no(501, 'Groups are not supported. Assign people to the app instead.');
      no(404, 'Not found.');
    } catch (e) {
      if (!(e instanceof ScimError)) log('error', 'SCIM request failed', { error: String(e && e.message || e), path });
      const status = e instanceof ScimError ? e.status : 500;
      if (res.headersSent) return res.end();
      return send(res, status, { schemas: [ERROR], status: String(status), ...(e.scimType ? { scimType: e.scimType } : {}), detail: e instanceof ScimError ? e.message : 'Something went wrong on the server.' });
    }
  };
}
