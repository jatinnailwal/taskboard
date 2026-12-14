// Sign in with a work account (Microsoft Entra ID, Google Workspace, Okta or any OpenID Connect provider).
// Authorization code flow with PKCE; the ID token is checked against the provider's published keys.
import { createHash, createPublicKey, verify, randomBytes } from 'node:crypto';

export const ssoConfig = () => {
  const issuer = (process.env.OIDC_ISSUER || '').replace(/\/$/, '');
  if (!issuer || !process.env.OIDC_CLIENT_ID) return null;
  return {
    issuer,
    clientId: process.env.OIDC_CLIENT_ID,
    clientSecret: process.env.OIDC_CLIENT_SECRET || '',
    label: process.env.OIDC_LABEL || 'your work account',
    domains: (process.env.OIDC_DOMAINS || '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
    workspace: process.env.OIDC_WORKSPACE || '',
  };
};

const b64url = (buf) => Buffer.from(buf).toString('base64url');
let discoveryCache = null;
let jwksCache = null;

async function discovery(cfg) {
  if (discoveryCache && discoveryCache.issuer === cfg.issuer && discoveryCache.until > Date.now()) return discoveryCache.doc;
  const res = await fetch(`${cfg.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Couldn't reach the sign-in provider (${res.status}).`);
  const doc = await res.json();
  discoveryCache = { issuer: cfg.issuer, doc, until: Date.now() + 3600_000 };
  return doc;
}

async function keyFor(doc, kid, retry = true) {
  if (!jwksCache || jwksCache.uri !== doc.jwks_uri || jwksCache.until < Date.now()) {
    const res = await fetch(doc.jwks_uri, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error('Couldn\'t load the sign-in provider\'s keys.');
    jwksCache = { uri: doc.jwks_uri, keys: (await res.json()).keys || [], until: Date.now() + 3600_000 };
  }
  const jwk = jwksCache.keys.find((k) => k.kid === kid) || (!kid && jwksCache.keys.length === 1 ? jwksCache.keys[0] : null);
  if (!jwk && retry) { jwksCache = null; return keyFor(doc, kid, false); }
  if (!jwk) throw new Error('The sign-in token was signed with an unknown key.');
  return createPublicKey({ key: jwk, format: 'jwk' });
}

// Pending sign-ins, kept for 10 minutes. One server process, so memory is enough.
const pending = new Map();
setInterval(() => { const now = Date.now(); for (const [k, v] of pending) if (v.until < now) pending.delete(k); }, 60_000).unref();

export async function startUrl(cfg, redirectUri, extra) {
  const doc = await discovery(cfg);
  const state = b64url(randomBytes(24));
  const nonce = b64url(randomBytes(24));
  const verifier = b64url(randomBytes(32));
  pending.set(state, { nonce, verifier, extra, until: Date.now() + 600_000 });
  const u = new URL(doc.authorization_endpoint);
  u.search = new URLSearchParams({
    response_type: 'code', client_id: cfg.clientId, redirect_uri: redirectUri, scope: 'openid email profile',
    state, nonce, code_challenge: b64url(createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', prompt: 'select_account',
  }).toString();
  return u.toString();
}

export async function finish(cfg, redirectUri, { code, state }) {
  const p = pending.get(String(state || ''));
  if (!p) throw new Error('This sign-in link has expired. Try again.');
  pending.delete(String(state));
  const doc = await discovery(cfg);
  const form = new URLSearchParams({ grant_type: 'authorization_code', code: String(code || ''), redirect_uri: redirectUri, client_id: cfg.clientId, code_verifier: p.verifier });
  if (cfg.clientSecret) form.set('client_secret', cfg.clientSecret);
  const res = await fetch(doc.token_endpoint, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' }, body: form, signal: AbortSignal.timeout(15_000) });
  const tok = await res.json().catch(() => ({}));
  if (!res.ok || !tok.id_token) throw new Error(`The sign-in provider refused the request${tok.error_description ? `: ${String(tok.error_description).slice(0, 160)}` : '.'}`);
  const claims = await checkIdToken(cfg, doc, tok.id_token, p.nonce);
  const email = String(claims.email || claims.preferred_username || claims.upn || '').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Your work account didn\'t share an email address.');
  if (claims.email_verified === false) throw new Error('Your work account\'s email address isn\'t verified.');
  if (cfg.domains.length && !cfg.domains.includes(email.split('@')[1])) throw new Error(`Accounts from ${email.split('@')[1]} can't sign in here.`);
  // Can this email be trusted to belong to this person? Yes when the provider says it checked it, or when only
  // allowed domains can sign in through a single organization's issuer (one that serves many organizations,
  // with {tenantid} in its issuer, would let any of them claim any address).
  const trusted = claims.email_verified === true || claims.email_verified === 'true'
    || (cfg.domains.length > 0 && !String(doc.issuer || cfg.issuer).includes('{tenantid}'));
  return { sub: `${claims.iss}|${claims.sub}`, email, name: String(claims.name || email.split('@')[0]).slice(0, 60), trusted, extra: p.extra };
}

export async function checkIdToken(cfg, doc, jwt, nonce) {
  const [h, b, s] = String(jwt).split('.');
  if (!h || !b || !s) throw new Error('The sign-in token is malformed.');
  const header = JSON.parse(Buffer.from(h, 'base64url').toString());
  const claims = JSON.parse(Buffer.from(b, 'base64url').toString());
  const algs = { RS256: 'sha256', RS384: 'sha384', RS512: 'sha512' };
  if (!algs[header.alg]) throw new Error('The sign-in token uses an unsupported signature.');
  const key = await keyFor(doc, header.kid);
  if (!verify(algs[header.alg], Buffer.from(`${h}.${b}`), key, Buffer.from(s, 'base64url'))) throw new Error('The sign-in token signature is not valid.');
  const now = Math.floor(Date.now() / 1000);
  const iss = String(claims.iss || '').replace(/\/$/, '');
  const wantIss = String(doc.issuer || cfg.issuer).replace(/\/$/, '');
  if (iss !== wantIss && !(wantIss.includes('{tenantid}') && claims.tid && iss === wantIss.replace('{tenantid}', claims.tid))) throw new Error('The sign-in token came from an unexpected issuer.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(cfg.clientId)) throw new Error('The sign-in token was meant for another app.');
  if (!claims.exp || claims.exp < now - 60) throw new Error('The sign-in token has expired. Try again.');
  if (claims.nonce !== nonce) throw new Error('The sign-in token doesn\'t match this sign-in. Try again.');
  return claims;
}
