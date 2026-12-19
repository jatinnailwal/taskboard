// Sample data for trying the app by hand: one workspace with four people (owner, admin, editor, view-only),
// two boards with cards in every column, history and comments, an epic with sub-tasks, a repeating card,
// overdue and idle cards, attached files, ideas with a sketch, and a card that arrived by email.
//
//   npm run sample                 start the app on http://localhost:3000 with fresh sample data
//   node tools/sample.js --seed-only   fill the sample database and stop
//
// The sample lives in its own folder (data/sample), filled fresh on every run. Your real database is not touched.
// SAMPLE_DIR and PORT change the folder and the port. Dates are relative to today, so "overdue" and "due today" stay true.
import { rmSync, mkdirSync, existsSync, readdirSync, writeFileSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, crc32 } from 'node:zlib';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIR = resolve(process.env.SAMPLE_DIR || join(ROOT, 'data', 'sample'));
// --real-ai: real AI answers on the sample data, with the AI settings from .env (OPENROUTER_API_KEY or ANTHROPIC_API_KEY,
// and AI_PROVIDER, AI_MODEL, OPENROUTER_ALLOW_TRAINING if set). Paid models bill each AI request to that key.
const REAL_AI = process.argv.includes('--real-ai');
if (REAL_AI) {
  let file = {};
  try { file = parseEnv(readFileSync(join(ROOT, '.env'), 'utf8')); } catch { /* no .env */ }
  for (const k of ['OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'AI_PROVIDER', 'AI_MODEL', 'OPENROUTER_ALLOW_TRAINING']) {
    if (!process.env[k] && file[k]) process.env[k] = file[k];
  }
  if (!process.env.OPENROUTER_API_KEY && !process.env.ANTHROPIC_API_KEY) {
    console.error('--real-ai needs an AI key. Add OPENROUTER_API_KEY=... (or ANTHROPIC_API_KEY=...) to the .env file, then run this again.');
    process.exit(1);
  }
}
const PORT = Number(process.env.PORT || 3000);
const BASE = `http://localhost:${PORT}`;
const SEED_ONLY = process.argv.includes('--seed-only');
const PASSWORD = 'sample-password';
const MARK = '.taskboard-sample';

// Start from an empty folder. Only a folder this script made (or an empty one) is ever cleared.
if (existsSync(DIR) && readdirSync(DIR).length && !existsSync(join(DIR, MARK))) {
  console.error(`${DIR} has other files in it, so it was left alone. Choose another folder with SAMPLE_DIR.`);
  process.exit(1);
}
try {
  // The marker goes last, so a clear that fails half way (a file still in use) can be retried.
  if (existsSync(DIR)) for (const f of readdirSync(DIR)) if (f !== MARK) rmSync(join(DIR, f), { recursive: true, force: true });
  rmSync(DIR, { recursive: true, force: true });
} catch (e) {
  console.error(`Couldn't clear ${DIR} (${e.code}). If the sample app is already running, stop it first.`);
  process.exit(1);
}
mkdirSync(DIR, { recursive: true });
writeFileSync(join(DIR, MARK), 'Made by tools/sample.js. Deleted and filled again on each run.\n');

Object.assign(process.env, {
  DB_FILE: join(DIR, 'taskboard.db'), FILES_DIR: join(DIR, 'files'), BACKUP_DIR: join(DIR, 'backups'),
  PORT: String(PORT), PUBLIC_URL: BASE, SIGNUP: 'invite', AI_MOCK: REAL_AI ? '' : '1', EMAIL_PROVIDER: 'log',
  NODE_ENV: 'test', // no "[email]" lines while filling; switched back on once the data is in
});
const { server } = await import('../server/index.js');
const { aiLabel } = await import('../server/ai.js');

/* ---------- dates relative to today ---------- */
const pad = (n) => String(n).padStart(2, '0');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const at = (n, h = 9) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };

/* ---------- one signed-in person talking to the API ---------- */
function person() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(BASE + path, { method, headers: { 'content-type': 'application/json', cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${data && data.error}`);
    return data;
  };
  call.upload = async (boardId, cardId, name, bytes) => {
    const res = await fetch(`${BASE}/api/boards/${boardId}/cards/${cardId}/files`, { method: 'POST', headers: { cookie, 'x-requested-with': 'taskboard', 'x-file-name': encodeURIComponent(name) }, body: bytes });
    if (!res.ok) throw new Error(`Uploading ${name} answered ${res.status}`);
  };
  return call;
}

// A small picture (a bar chart on a white background), made without any image package.
function png(w, h, pixel) {
  const chunk = (kind, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(kind), data])));
    return Buffer.concat([len, Buffer.from(kind), data, crc]);
  };
  const rows = [];
  for (let y = 0; y < h; y++) { rows.push(0); for (let x = 0; x < w; x++) rows.push(...pixel(x, y)); }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.from(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const chart = png(240, 160, (x, y) => {
  const bars = [[30, 60], [80, 100], [130, 40], [180, 120]];
  return bars.some(([bx, bh]) => x >= bx && x < bx + 34 && y >= 150 - bh && y < 150) ? [31, 95, 214] : y === 150 ? [27, 35, 51] : [255, 255, 255];
});
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj 4 0 obj<</Length 58>>stream\nBT /F1 18 Tf 24 70 Td (Margin by channel - draft) Tj ET\nendstream endobj 5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

async function seed() {
  const sam = person(), sara = person(), omar = person(), priya = person();
  await sam('POST', '/api/auth/signup', { name: 'Sam Taylor', email: 'sam@example.com', password: PASSWORD, workspace: 'Data & Analytics' });
  const ws = (await sam('GET', '/api/me')).workspaces[0];
  const team = ws.boards[0].id;
  for (const [who, name, email, role] of [[sara, 'Sara Khan', 'sara@example.com', 'admin'], [omar, 'Omar Ali', 'omar@example.com', 'member'], [priya, 'Priya Nair', 'priya@example.com', 'viewer']]) {
    const inv = await sam('POST', `/api/workspaces/${ws.id}/invites`, { role });
    await who('POST', '/api/auth/signup', { name, email, password: PASSWORD, invite: inv.token });
  }
  const ids = {};
  for (const m of (await sam('GET', `/api/boards/${team}`)).members) ids[m.email.split('@')[0]] = m.id;
  const by = { sam, sara, omar, priya };

  /* cards, with the history each would have if people had done it by hand */
  const blank = { area: 'planning', assignee: '', status: 'todo', priority: '', due: '', start: '', remind: '', repeat: '', type: 'task', parent: '', next: '', waiting: '', checklist: [], note: '', asOf: '', source: 'added', idea: '', files: [] };
  let order = 0, n = 0;
  const card = async (board, id, made, k, who = 'sam') => {
    const { touched = made, created = k.status || 'todo', ...fields } = k;
    const c = { ...blank, ...fields, assignee: fields.assignee ? ids[fields.assignee] : '', order: order++ * 1000, createdAt: at(made), updatedAt: at(touched) };
    await by[who]('PUT', `/api/boards/${board}/docs/cards/${id}`, c);
    await by[who]('PUT', `/api/boards/${board}/docs/moves/m${++n}`, { card: id, title: c.title, from: '', to: created, pTo: c.priority, comment: '', at: at(made), kind: 'created' });
  };
  const move = (board, id, title, from, to, d, comment = '', who = 'sam') => by[who]('PUT', `/api/boards/${board}/docs/moves/m${++n}`, { card: id, title, from, to, comment, at: at(d, 11), kind: 'move' });
  const comment = (board, id, title, status, d, text, who) => by[who]('PUT', `/api/boards/${board}/docs/moves/m${++n}`, { card: id, title, from: status, to: status, comment: text, at: at(d, 15), kind: 'note' });

  // Team board: the five standard areas (Planning, Delivery, Operations, People, Admin)
  await card(team, 'epic-analytics', -21, { title: 'Self-serve analytics for sales', type: 'epic', status: 'doing', created: 'todo', assignee: 'sam', priority: 'P1', due: day(30), note: 'Sales leads can answer their own questions without waiting for the data team.', touched: -2 });
  await move(team, 'epic-analytics', 'Self-serve analytics for sales', 'todo', 'doing', -14, 'Kick-off done with the sales leads');
  await card(team, 'dashboard', -9, { title: 'Q1 revenue dashboard refresh', status: 'doing', created: 'todo', area: 'delivery', assignee: 'sam', priority: 'P1', start: day(-6), due: day(2), next: 'Validate the bookings join with finance', note: 'Finance wants margin by sales channel this time.', checklist: [{ t: 'Pull November data', d: true }, { t: 'Rebuild the margin view', d: false }, { t: 'Review with finance', d: false }], touched: -1 });
  await move(team, 'dashboard', 'Q1 revenue dashboard refresh', 'todo', 'doing', -6, 'Started after the finance sync');
  await comment(team, 'dashboard', 'Q1 revenue dashboard refresh', 'doing', -1, 'Finance confirmed the channel split, so we can go ahead with the new view.', 'sara');
  await card(team, 'budget', -12, { title: 'Budget 2027 draft', status: 'doing', created: 'todo', area: 'planning', assignee: 'omar', priority: 'P2', start: day(-4), due: day(12), next: 'Collect department inputs', touched: -3 }, 'omar');
  await move(team, 'budget', 'Budget 2027 draft', 'todo', 'doing', -4, '', 'omar');
  await card(team, 'security', -11, { title: 'Set up row-level security in the BI tool', status: 'doing', created: 'todo', area: 'ops', assignee: 'omar', parent: 'epic-analytics', priority: 'P2', start: day(-5), due: day(9), touched: -1 }, 'omar');
  await move(team, 'security', 'Set up row-level security in the BI tool', 'todo', 'doing', -5, '', 'omar');
  await card(team, 'contract', -10, { title: 'Supplier contract review', status: 'waiting', created: 'doing', area: 'ops', assignee: 'sam', priority: 'P1', due: day(1), waiting: 'Legal', remind: day(1), touched: -3 });
  await move(team, 'contract', 'Supplier contract review', 'doing', 'waiting', -3, 'Sent to Legal for review');
  await card(team, 'kpi-pack', -5, { title: 'Monthly KPI pack', status: 'todo', area: 'delivery', assignee: 'sara', priority: 'P0', due: day(0), repeat: 'monthly', next: 'Pull the numbers', touched: -1 }, 'sara');
  await comment(team, 'kpi-pack', 'Monthly KPI pack', 'todo', -1, 'Leadership asked for this by end of day.', 'sam');
  await card(team, 'invoices', -16, { title: 'Reconcile October supplier invoices', status: 'todo', area: 'admin', assignee: 'sara', priority: 'P1', due: day(-3), next: 'Match the open invoices to purchase orders', touched: -4 }, 'sara');
  await card(team, 'hiring', -8, { title: 'Hiring plan for two analysts', status: 'todo', area: 'people', assignee: 'sam', priority: 'P2', due: day(8), checklist: [{ t: 'Write the job descriptions', d: false }, { t: 'Agree the budget', d: false }], touched: -2 });
  await card(team, 'churn', -7, { title: 'Customer churn deep dive', status: 'todo', area: 'delivery', assignee: 'omar', priority: 'P1', parent: 'epic-analytics', due: day(5), idea: 'idea-churn', touched: -2 }, 'omar');
  // Puts something in Omar's "For you" bell: a comment on his card that mentions him.
  await comment(team, 'churn', 'Customer churn deep dive', 'todo', -1, '@Omar the retention export is in the shared folder. Can you start with the enterprise accounts?', 'sara');
  await card(team, 'training', -6, { title: 'Train sales leads on the new dashboards', status: 'todo', area: 'people', assignee: 'sara', parent: 'epic-analytics', start: day(14), due: day(20), touched: -2 }, 'sara');
  await card(team, 'data-quality', -20, { title: 'Data quality checks for the hotel feed', status: 'todo', area: 'ops', touched: -20 });
  await card(team, 'licences', -2, { title: 'Review the BI tool licences', status: 'todo', area: 'admin', assignee: 'sara', touched: -2 }, 'sara');
  await card(team, 'offsite', -15, { title: 'Team offsite agenda', status: 'waiting', created: 'todo', area: 'people', assignee: 'sam', priority: 'P3', touched: -6 });
  await move(team, 'offsite', 'Team offsite agenda', 'todo', 'waiting', -6, 'Paused until the budget is agreed');
  await card(team, 'november', -14, { title: 'Close November reporting', status: 'done', created: 'doing', area: 'delivery', assignee: 'sara', touched: -3 }, 'sara');
  await move(team, 'november', 'Close November reporting', 'doing', 'done', -3, 'Sent to the leadership team', 'sara');
  await card(team, 'bookings', -13, { title: 'Refresh the weekly bookings report', status: 'done', created: 'doing', area: 'delivery', assignee: 'sam', touched: -6 });
  await move(team, 'bookings', 'Refresh the weekly bookings report', 'doing', 'done', -6, 'Automated, so it now refreshes every Monday');
  await card(team, 'macro', -25, { title: 'Old Excel macro clean-up', status: 'dropped', created: 'todo', area: 'admin', touched: -10 });
  await move(team, 'macro', 'Old Excel macro clean-up', 'todo', 'dropped', -10, 'Replaced by the new pipeline');

  // files on a card (each adds its own history entry)
  await sam.upload(team, 'dashboard', 'Margin by channel - draft.pdf', pdf);
  await sara.upload(team, 'dashboard', 'Whiteboard chart.png', chart);

  // ideas: one new with a sketch, one already turned into a task
  const sketch = [
    { c: '#1b2333', w: 6, p: [[150, 600], [1050, 600]] },
    { c: '#1b2333', w: 6, p: [[150, 600], [150, 120]] },
    { c: '#1f5fd6', w: 12, p: [[260, 600], [260, 420]] }, { c: '#1f5fd6', w: 12, p: [[420, 600], [420, 330]] },
    { c: '#1f5fd6', w: 12, p: [[580, 600], [580, 260]] }, { c: '#d92d20', w: 12, p: [[740, 600], [740, 450]] },
    { c: '#178a4a', w: 6, p: [[220, 470], [420, 380], [580, 300], [900, 180]] },
  ];
  await sara('PUT', `/api/boards/${team}/docs/ideas/idea-pipeline`, { title: 'Bookings pipeline view', text: 'One page per region: bookings so far, forecast to month end, and the deals at risk in red.', strokes: sketch, w: 1200, h: 700, status: 'new', taskIds: [], createdAt: at(-2, 10), updatedAt: at(-2, 10) });
  await omar('PUT', `/api/boards/${team}/docs/ideas/idea-churn`, { title: 'Churn early-warning score', text: 'Score each account weekly on logins, tickets and late payments, and flag the riskiest to account managers.', strokes: [], w: 1200, h: 700, status: 'tasked', taskIds: ['churn'], createdAt: at(-9, 14), updatedAt: at(-7, 9) });
  await sam('PUT', `/api/boards/${team}/docs/meta/settings`, { wip: 1, wipEach: true, stale: 14, rules: {} });

  // a card that came in by email, through the board's intake address
  const inbox = await sam('POST', `/api/boards/${team}/inbox`, {});
  const mail = await fetch(inbox.url.replace(/^https?:\/\/[^/]+/, BASE), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ subject: 'Fwd: Renew the office lease p2', text: 'The landlord needs our answer before the end of the month.', from: 'Omar Ali <omar@example.com>' }) });
  if (mail.status !== 201) throw new Error(`The email card answered ${mail.status}`);

  // Website launch: a second board with its own areas
  const web = (await sara('POST', `/api/workspaces/${ws.id}/boards`, { name: 'Website launch', areas: [{ n: 'Design', c: '#6a4bc4' }, { n: 'Build', c: '#1f5fd6' }, { n: 'Content', c: '#0f8a7e' }, { n: 'Launch', c: '#c25e00' }] })).id;
  await card(web, 'homepage', -10, { title: 'Design the new homepage', status: 'doing', created: 'todo', area: 'design', assignee: 'sara', priority: 'P1', start: day(-7), due: day(4), next: 'Share the second draft with Sam', touched: -1 }, 'sara');
  await move(web, 'homepage', 'Design the new homepage', 'todo', 'doing', -7, 'First draft is up for comments', 'sara');
  await card(web, 'blog', -6, { title: 'Write the launch blog post', status: 'todo', area: 'content', assignee: 'omar', priority: 'P2', due: day(10), touched: -6 }, 'omar');
  await card(web, 'tags', -8, { title: 'Set up analytics tags', status: 'waiting', created: 'doing', area: 'build', assignee: 'omar', priority: 'P2', waiting: 'Marketing', due: day(6), touched: -2 }, 'omar');
  await move(web, 'tags', 'Set up analytics tags', 'doing', 'waiting', -2, 'Need the list of events from Marketing', 'omar');
  await card(web, 'launch-day', -4, { title: 'Launch day checklist', status: 'todo', area: 'launch', assignee: 'sam', priority: 'P1', due: day(14), checklist: [{ t: 'Freeze changes the day before', d: false }, { t: 'Check redirects', d: false }, { t: 'Post on social channels', d: false }], touched: -4 });
  await card(web, 'hosting', -18, { title: 'Pick the hosting provider', status: 'done', created: 'doing', area: 'build', assignee: 'sam', touched: -12 });
  await move(web, 'hosting', 'Pick the hosting provider', 'doing', 'done', -12, 'Chose the managed plan');
  await card(web, 'social', -1, { title: 'Ideas for launch social posts', status: 'todo', area: 'content', touched: -1 }, 'sara');

  return { workspace: ws.id, boards: { team, web }, people: ids };
}

/* ---------- run ---------- */
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Stop the other app, or choose another port with PORT=3001.` : e.message);
  process.exit(1);
});
await new Promise((r) => server.listen(PORT, r));
let made;
try { made = await seed(); } catch (e) {
  console.error('Filling the sample data failed:', e.message);
  process.exit(1);
}
delete process.env.NODE_ENV;
console.log(`
Sample data is ready (${DIR}).
Open ${BASE} and sign in with any of these. The password for all of them is: ${PASSWORD}

  sam@example.com     Sam Taylor    Owner
  sara@example.com    Sara Khan     Admin
  omar@example.com    Omar Ali      Can edit
  priya@example.com   Priya Nair    Can only view

Boards: "Team board" (${made.boards.team}) and "Website launch" (${made.boards.web}).
${REAL_AI ? `AI is real (${aiLabel()}).` : 'AI gives sample answers (add --real-ai to use your AI key).'} Emails are printed here instead of sent.`);
if (SEED_ONLY) { server.closeAllConnections(); server.close(); }
else console.log('\nPress Ctrl+C to stop. Running "npm run sample" again starts over with fresh data.');
