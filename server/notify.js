// Messages that leave the app: email (morning digest, assignment alerts) and
// Teams / Slack / other webhooks for board activity.
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import { createHmac, randomBytes } from 'node:crypto';

export const STATUS_NAMES = {
  sort: 'To sort', todo: 'Not started', doing: 'In progress', waiting: 'Pending / waiting',
  hold: 'On hold', done: 'Completed', dropped: 'Dropped',
};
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
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (!allowHttp && (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || isPrivate(host))) return 'That address points inside your network. Use the webhook address from Teams, Slack or your automation tool.';
  return '';
}
function isPrivate(host) {
  const v = isIP(host);
  if (v === 4) {
    const [a, b] = host.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  if (v === 6) return host === '::1' || /^f[cd]/i.test(host) || /^fe80/i.test(host);
  return false;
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
  // Check where the name points right before sending, so a public name can't be switched to an inside address.
  if (process.env.WEBHOOK_ALLOW_HTTP !== '1') {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
    const { address } = isIP(host) ? { address: host } : await lookup(host);
    if (isPrivate(address)) throw new Error('The webhook address points inside your network');
  }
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
  const res = await fetch(url, { method: 'POST', headers, body: raw, signal: AbortSignal.timeout(10_000), redirect: 'error' });
  if (!res.ok) throw new Error(`Webhook answered ${res.status}`);
}

// One line describing a history record, e.g. Sara moved "Payroll file" from Not started to In progress.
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
