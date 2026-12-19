// Messages that leave the app: email (morning digest, assignment alerts) and
// Teams / Slack / other webhooks for board activity.
import { isIP } from 'node:net';
import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { createHmac, randomBytes } from 'node:crypto';

export const STATUS_NAMES = {
  todo: 'To do', doing: 'In progress', waiting: 'Waiting', done: 'Done', dropped: 'Dropped',
  // Older history records still name the two columns that were merged in.
  sort: 'To sort', hold: 'On hold',
};
// "To sort" became To do and "On hold" became Waiting (December 2026). Anything still sending the old names
// (an old page, an export, another app) is moved to the new column.
export const normStatus = (s) => (s === 'sort' ? 'todo' : s === 'hold' ? 'waiting' : s);
export const publicUrl = () => (process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');

/* ---------------- email ---------------- */
// EMAIL_PROVIDER: resend | postmark | log (log keeps messages in memory and prints them; for tests and trials)
const outbox = [];
export const sentEmails = () => outbox;
export const emailEnabled = () => ['resend', 'postmark', 'log'].includes(process.env.EMAIL_PROVIDER || '');

export async function sendEmail({ to, subject, text, html }) {
  const provider = process.env.EMAIL_PROVIDER || '';
  const from = process.env.EMAIL_FROM || 'Taskboard <taskboard@example.com>';
  if (provider === 'log') {
    outbox.push({ to, subject, text, html, at: Date.now() });
    if (outbox.length > 500) outbox.shift();
    if (process.env.NODE_ENV !== 'test') {
      // The links too, so a password reset can be finished on a trial server.
      const links = [...new Set(String(text || '').match(/https?:\/\/\S+/g) || [])].slice(0, 3);
      console.log(`[email] to ${to}: ${subject}${links.map((l) => `\n        ${l}`).join('')}`);
    }
    return true;
  }
  let res;
  if (provider === 'resend') {
    res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to: [to], subject, text, html }),
      signal: AbortSignal.timeout(20_000),
    });
  } else if (provider === 'postmark') {
    res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { 'x-postmark-server-token': process.env.POSTMARK_TOKEN || '', 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ From: from, To: to, Subject: subject, TextBody: text, HtmlBody: html, MessageStream: 'outbound' }),
      signal: AbortSignal.timeout(20_000),
    });
  } else return false;
  if (!res.ok) throw new Error(`Email failed (${res.status}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return true;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function emailLayout(title, sections, footer) {
  const html = `<!doctype html><html><body style="margin:0;background:#f5f6fa;font-family:Segoe UI,Arial,sans-serif;color:#121a2e">
  <div style="max-width:620px;margin:0 auto;padding:24px">
  <div style="background:#0b1f4b;color:#fff;border-radius:14px 14px 0 0;padding:20px 24px;font-size:20px;font-weight:700">${esc(title)}</div>
  <div style="background:#fff;border:1px solid #e3e7f0;border-top:0;border-radius:0 0 14px 14px;padding:8px 24px 20px">
  ${sections.map((s) => `<h2 style="font-size:16px;margin:20px 0 8px">${esc(s.h)}</h2>${s.items.map((i) => `<p style="margin:0 0 8px;line-height:1.45">${i.link ? `<a href="${esc(i.link)}" style="color:#0b1f4b;font-weight:600">${esc(i.text)}</a>` : esc(i.text)}${i.meta ? `<br><span style="color:#5a6478;font-size:14px">${esc(i.meta)}</span>` : ''}</p>`).join('')}`).join('')}
  ${footer ? `<p style="color:#5a6478;font-size:13px;margin-top:24px">${footer}</p>` : ''}
  </div></div></body></html>`;
  const text = `${title}\n\n` + sections.map((s) => `${s.h}\n` + s.items.map((i) => `- ${i.text}${i.meta ? ` (${i.meta})` : ''}${i.link ? `\n  ${i.link}` : ''}`).join('\n')).join('\n\n');
  return { html, text };
}

/* ---------------- webhooks (Teams, Slack, anything that takes JSON) ---------------- */
export function checkHookUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return 'Enter the full web address of the webhook, starting with https://'; }
  const allowHttp = process.env.WEBHOOK_ALLOW_HTTP === '1';
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) return 'The webhook address must start with https://';
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!allowHttp && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || isPrivate(host))) return 'That address points inside your network. Use the webhook address from Teams, Slack or your automation tool.';
  return '';
}
// Addresses a webhook must never reach: this machine, the local network, the cloud metadata service
// (169.254.169.254) and the like. IPv6 forms that carry an IPv4 address inside are checked as that IPv4 address.
export function isPrivate(host) {
  const v = isIP(host);
  if (v === 4) {
    const [a, b, c] = host.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v !== 6) return false;
  const g = v6Groups(host);
  if (!g) return true;
  const v4 = (hi, lo) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  const zero = (from, to) => g.slice(from, to).every((x) => x === 0);
  if (zero(0, 5) && g[5] === 0xffff) return isPrivate(v4(g[6], g[7])); // ::ffff:a.b.c.d (IPv4-mapped)
  if (zero(0, 6)) return true; // ::, ::1 and the old ::a.b.c.d form
  if (g[0] === 0x64 && g[1] === 0xff9b) return zero(2, 6) ? isPrivate(v4(g[6], g[7])) : true; // NAT64
  if (g[0] === 0x2002) return isPrivate(v4(g[1], g[2])); // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8)) return true; // Teredo, documentation
  return (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00;
}
// The eight 16-bit groups of an IPv6 address (with :: expanded and a trailing a.b.c.d turned into two groups).
function v6Groups(addr) {
  let s = String(addr).split('%')[0].toLowerCase();
  const dotted = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const p = dotted.slice(1).map(Number);
    if (p.some((x) => x > 255)) return null;
    s = s.slice(0, -dotted[0].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const groups = halves.length === 2 ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  if (groups.length !== 8 || groups.some((x) => !/^[0-9a-f]{1,4}$/.test(x))) return null;
  return groups.map((x) => parseInt(x, 16));
}
// Used as the connection is made, so every address the name points to is checked, and the name can't be
// switched to an inside address between the check and the send.
function guardedLookup(hostname, options, cb) {
  dnsLookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return cb(err);
    if (!list.length || list.some((x) => isPrivate(x.address))) return cb(Object.assign(new Error('The webhook address points inside your network'), { code: 'EPRIVATE' }));
    if (options && options.all) cb(null, list);
    else cb(null, list[0].address, list[0].family);
  });
}
// POST a body and answer { status }. Redirects are not followed.
function postJson(url, headers, body, guard) {
  const u = new URL(url);
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, { method: 'POST', headers: { ...headers, 'content-length': Buffer.byteLength(body) }, ...(guard ? { lookup: guardedLookup } : {}) }, (res) => {
      res.resume();
      res.on('end', () => { clearTimeout(timer); resolve({ status: res.statusCode }); });
    });
    const timer = setTimeout(() => req.destroy(new Error('The webhook took more than 10 seconds to answer')), 10_000);
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end(body);
  });
}
export const hookKind = (url) => {
  const h = new URL(url).hostname;
  if (/(^|\.)slack\.com$/.test(h)) return 'slack';
  if (/(logic\.azure\.com|powerplatform\.com|webhook\.office\.com|office\.com)$/.test(h)) return 'teams';
  return 'json';
};

// Signed the Standard Webhooks way (standardwebhooks.com), so receivers can use a ready-made library:
// webhook-signature is "v1," + base64 HMAC-SHA256 of "<webhook-id>.<webhook-timestamp>.<body>", keyed with the secret after "whsec_".
export const newHookSecret = () => 'whsec_' + randomBytes(24).toString('base64');
export function signHook(secret, id, timestamp, body) {
  const key = Buffer.from(String(secret).replace(/^whsec_/, ''), 'base64');
  return 'v1,' + createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
}

// id stays the same when a message is sent again, so the receiver can drop repeats.
export async function postHook(url, { text, link, event }, { secret = '', id = 'msg_' + randomBytes(12).toString('hex') } = {}) {
  const kind = hookKind(url);
  // Check where the address points as the connection is made: an address written as numbers here, a name in
  // guardedLookup(), so a public name can't be switched to an inside address before sending.
  const guard = process.env.WEBHOOK_ALLOW_HTTP !== '1';
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  if (guard && isIP(host) && isPrivate(host)) throw new Error('The webhook address points inside your network');
  let body;
  if (kind === 'slack') body = { text: link ? `${text}\n<${link}|Open the board>` : text };
  else if (kind === 'teams') {
    body = {
      type: 'message',
      attachments: [{
        contentType: 'application/vnd.microsoft.card.adaptive',
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.4',
          body: [{ type: 'TextBlock', text, wrap: true }],
          actions: link ? [{ type: 'Action.OpenUrl', title: 'Open the board', url: link }] : [],
        },
      }],
    };
  } else body = { text, link, event };
  const raw = JSON.stringify(body);
  const headers = { 'content-type': 'application/json' };
  if (secret) {
    const ts = String(Math.floor(Date.now() / 1000));
    Object.assign(headers, { 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': signHook(secret, id, ts, raw) });
  }
  const res = await postJson(url, headers, raw, guard);
  if (res.status < 200 || res.status > 299) throw new Error(`Webhook answered ${res.status}`);
}

// One line describing a history record, e.g. Sara moved "Payroll file" from To do to In progress.
export function describeMove(m, who) {
  const t = `“${String(m.title || 'a card').slice(0, 120)}”`;
  const say = (s) => s + (m.comment ? `: ${String(m.comment).slice(0, 300)}` : '');
  if (m.kind === 'created') return say(`${who} added ${t} to ${STATUS_NAMES[m.to] || 'the board'}`);
  if (m.kind === 'move') return say(`${who} moved ${t} from ${STATUS_NAMES[m.from] || m.from} to ${STATUS_NAMES[m.to] || m.to}`);
  if (m.kind === 'note') return `${who} ${m.re ? 'replied to a comment on' : 'commented on'} ${t}: ${String(m.comment || '').slice(0, 300)}`;
  if (m.kind === 'priority') return say(`${who} changed the priority of ${t} to ${m.pTo || 'none'}`);
  if (m.kind === 'edit') return say(`${who} updated ${t}${m.changes ? ` (${String(m.changes).slice(0, 200)})` : ''}`);
  return '';
}
export const isMajor = (m) => m.kind === 'created' || (m.kind === 'move' && (m.to === 'done' || m.to === 'waiting'));
