// Direct messages in Slack: the same things the bell shows, sent to each person by your Slack app.
// SLACK_BOT_TOKEN is the app's bot token (xoxb-…), with the scopes chat:write, users:read and users:read.email.
// People are found by the email they sign in with, so nobody has to link accounts.
// SLACK_API_URL is only for tests (a fake Slack).

const api = () => (process.env.SLACK_API_URL || 'https://slack.com/api').replace(/\/$/, '');
export const slackEnabled = () => /^xoxb-/.test(process.env.SLACK_BOT_TOKEN || '');

const MESSAGES = {
  invalid_auth: "The Slack token isn't valid. Ask whoever runs the app to check SLACK_BOT_TOKEN.",
  not_authed: "The Slack token isn't valid. Ask whoever runs the app to check SLACK_BOT_TOKEN.",
  token_revoked: 'The Slack app was removed from Slack. Ask whoever runs the app to add it again.',
  account_inactive: 'The Slack app was removed from Slack. Ask whoever runs the app to add it again.',
  missing_scope: 'The Slack app is missing a permission. It needs chat:write, users:read and users:read.email.',
};

async function call(method, params, tries = 2) {
  let res;
  try {
    res = await fetch(`${api()}/${method}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new Error("Couldn't reach Slack. Try again in a few minutes.");
  }
  if (res.status === 429 && tries > 1) {
    // Slack says how long to wait. Wait that long once (at most 30 seconds), then try again.
    const ra = res.headers.get('retry-after');
    const wait = Math.min(ra !== null && Number(ra) >= 0 ? Number(ra) : 1, 30);
    await new Promise((r) => setTimeout(r, wait * 1000));
    return call(method, params, tries - 1);
  }
  const data = await res.json().catch(() => ({ ok: false, error: `http_${res.status}` }));
  if (!data.ok) {
    const e = new Error(MESSAGES[data.error] || `Slack said: ${data.error || 'unknown error'}`);
    e.code = data.error;
    throw e;
  }
  return data;
}

// Slack account ids by email. Someone with no Slack account is checked again after an hour.
// Lookups already on their way are shared, so a burst of messages to one person asks Slack once.
const ids = new Map();
const asking = new Map();
const FOUND_MS = 24 * 3600_000, MISSING_MS = 3600_000;
export async function slackIdFor(email, { fresh = false } = {}) {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return '';
  const hit = ids.get(key);
  if (!fresh && hit && Date.now() - hit.at < (hit.id ? FOUND_MS : MISSING_MS)) return hit.id;
  if (!fresh && asking.has(key)) return asking.get(key);
  const p = lookup(key).finally(() => asking.delete(key));
  asking.set(key, p);
  return p;
}
async function lookup(key) {
  let id = '';
  try {
    const { user } = await call('users.lookupByEmail', { email: key });
    id = user && !user.deleted && !user.is_bot ? user.id : '';
  } catch (e) {
    if (e.code !== 'users_not_found') throw e;
  }
  if (ids.size > 5000) ids.clear();
  ids.set(key, { id, at: Date.now() });
  return id;
}

// Slack's text format treats & < > as markup.
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function slackMessage({ text, boardName, link, appName = 'Taskboard' }) {
  const blocks = [
    { type: 'section', text: { type: 'mrkdwn', text: esc(text) } },
    { type: 'context', elements: [{ type: 'mrkdwn', text: esc(boardName ? `${boardName} · ${appName}` : appName) }] },
  ];
  if (link) blocks.push({ type: 'actions', elements: [{ type: 'button', text: { type: 'plain_text', text: 'Open the card' }, url: link }] });
  return { text, blocks };
}

// Sends a direct message to whoever has this email in Slack. Returns false when there is no such person.
export async function sendSlack(email, message, opts) {
  const channel = await slackIdFor(email, opts);
  if (!channel) return false;
  const { text, blocks } = slackMessage(message);
  await call('chat.postMessage', { channel, text: text.slice(0, 3000), blocks: JSON.stringify(blocks), unfurl_links: 'false', unfurl_media: 'false' });
  return true;
}
