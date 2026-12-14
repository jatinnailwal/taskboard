// Turns a Trello board export (JSON) or a Jira issue export (CSV) into Taskboard cards.
// Runs in the browser and in Node tests. Pure functions: no network, no DOM.

const AREA_COLORS = ['#1f5fd6', '#0f8a7e', '#c25e00', '#6a4bc4', '#be185d', '#2f7d32', '#b42318', '#0e7490', '#a16207', '#4d7c0f', '#64748b'];
const TRELLO_COLORS = { green: '#2f7d32', yellow: '#a16207', orange: '#c25e00', red: '#b42318', purple: '#6a4bc4', blue: '#1f5fd6', sky: '#0e7490', lime: '#4d7c0f', pink: '#be185d', black: '#334155' };

const safeId = (prefix, raw) => (prefix + String(raw).replace(/[^A-Za-z0-9_-]/g, '')).slice(0, 64);
const pad = (n) => String(n).padStart(2, '0');
const localDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const isoDay = (v) => {
  if (!v) return '';
  const d = new Date(v);
  return isNaN(d) ? '' : localDay(d);
};
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'area';

export function mapStatus(name) {
  const n = String(name || '').toLowerCase();
  if (/\b(done|complete|completed|closed|finished|shipped|released|resolved)\b/.test(n)) return 'done';
  if (/(won'?t do|cancel|dropped|rejected|abandon)/.test(n)) return 'dropped';
  if (/(block|wait|pending|review|approval|feedback|\bqa\b|testing)/.test(n)) return 'waiting';
  if (/(hold|paused|parked|later|someday|icebox)/.test(n)) return 'hold';
  if (/(doing|progress|\bwip\b|working|active|current|this week|today|develop)/.test(n)) return 'doing';
  if (/(inbox|backlog|\bideas?\b|triage|\bnew\b|unsorted|parking)/.test(n)) return 'sort';
  return 'todo';
}

export function mapPriority(name) {
  const n = String(name || '').toLowerCase().trim();
  const p = n.match(/^p([0-3])\b/);
  if (p) return 'P' + p[1];
  if (/(highest|blocker|critical|urgent)/.test(n)) return 'P0';
  if (/(high|major|important)/.test(n)) return 'P1';
  if (/(medium|normal)/.test(n)) return 'P2';
  if (/(low|minor|trivial)/.test(n)) return 'P3';
  return '';
}

function matchMember(members, ...names) {
  for (const raw of names) {
    const n = String(raw || '').trim().toLowerCase();
    if (!n) continue;
    const hit = members.find((m) => m.name.toLowerCase() === n || String(m.email || '').toLowerCase() === n || String(m.email || '').split('@')[0].toLowerCase() === n);
    if (hit) return hit.id;
  }
  return '';
}

// Most-used labels become areas (up to 11), plus "General" for the rest.
function pickAreas(counts, colorOf) {
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 11).map(([n]) => n);
  const areas = [];
  const keyOf = new Map();
  const used = new Set();
  top.forEach((n, i) => {
    let k = slug(n);
    while (used.has(k)) k = (k + '-x').slice(-24);
    used.add(k);
    keyOf.set(n, k);
    areas.push({ k, n: n.slice(0, 40), s: n.slice(0, 20), c: (colorOf && colorOf(n)) || AREA_COLORS[i % AREA_COLORS.length] });
  });
  let general = 'general';
  while (used.has(general)) general += '-x';
  areas.push({ k: general, n: 'General', s: 'General', c: '#64748b' });
  return { areas, keyOf, general };
}

function card(base) {
  return {
    title: '', area: '', assignee: '', status: 'todo', priority: '', due: '', start: '', remind: '', repeat: '',
    type: 'task', parent: '', next: '', waiting: '', checklist: [], note: '', asOf: '', order: 0,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), source: 'import', idea: '', ...base,
  };
}

/* ---------------- Trello ---------------- */
export function fromTrello(json, { members = [], includeArchived = false } = {}) {
  if (!json || !Array.isArray(json.cards) || !Array.isArray(json.lists)) throw new Error('This file is not a Trello board export. In Trello, open the board menu, choose Print, export and share, then Export as JSON.');
  const lists = new Map(json.lists.map((l) => [l.id, l]));
  const people = new Map((json.members || []).map((m) => [m.id, m]));
  const labelsById = new Map((json.labels || []).map((l) => [l.id, l]));
  const labelName = (l) => (l && (l.name || '').trim()) || '';
  const isPriLabel = (n) => mapPriority(n) && /^(p[0-3]|urgent|critical|high|medium|low|highest|lowest)$/i.test(n.trim());

  const live = json.cards.filter((c) => includeArchived || (!c.closed && !(lists.get(c.idList) || {}).closed));
  const counts = new Map();
  for (const c of live) for (const l of c.labels || (c.idLabels || []).map((id) => labelsById.get(id))) {
    const n = labelName(l);
    if (n && !isPriLabel(n)) counts.set(n, (counts.get(n) || 0) + 1);
  }
  const labelColor = new Map((json.labels || []).map((l) => [labelName(l), TRELLO_COLORS[(l.color || '').replace(/_.*$/, '')]]));
  const { areas, keyOf, general } = pickAreas(counts, (n) => labelColor.get(n));

  const checklists = new Map();
  for (const cl of json.checklists || []) {
    const items = (cl.checkItems || []).slice().sort((a, b) => (a.pos || 0) - (b.pos || 0)).map((i) => ({ t: String(i.name || '').slice(0, 300), d: i.state === 'complete' }));
    checklists.set(cl.idCard, [...(checklists.get(cl.idCard) || []), ...items]);
  }
  const comments = new Map();
  for (const a of json.actions || []) {
    if (a.type !== 'commentCard' || !a.data || !a.data.card) continue;
    const list = comments.get(a.data.card.id) || [];
    list.push({ text: String(a.data.text || ''), at: a.date, who: (a.memberCreator && a.memberCreator.fullName) || '' });
    comments.set(a.data.card.id, list);
  }

  const cards = [];
  const moves = [];
  const unmatched = new Set();
  const sorted = live.slice().sort((a, b) => (a.pos || 0) - (b.pos || 0));
  sorted.forEach((c, i) => {
    const list = lists.get(c.idList) || {};
    let status = mapStatus(list.name);
    if (c.dueComplete) status = 'done';
    const labels = (c.labels || (c.idLabels || []).map((id) => labelsById.get(id))).map(labelName).filter(Boolean);
    const pri = labels.map(mapPriority).find((p, k) => p && isPriLabel(labels[k])) || '';
    const area = labels.map((n) => keyOf.get(n)).find(Boolean) || general;
    const who = (c.idMembers || []).map((id) => people.get(id)).filter(Boolean);
    const assignee = who.map((m) => matchMember(members, m.fullName, m.username)).find(Boolean) || '';
    who.forEach((m) => { if (!matchMember(members, m.fullName, m.username)) unmatched.add(m.fullName || m.username); });
    const created = /^[0-9a-f]{24}$/.test(c.id) ? new Date(parseInt(c.id.slice(0, 8), 16) * 1000).toISOString() : new Date().toISOString();
    const notes = [];
    if (c.desc) notes.push(String(c.desc).slice(0, 8000));
    if (who.length && !assignee) notes.push('Trello members: ' + who.map((m) => m.fullName || m.username).join(', '));
    if (c.shortUrl) notes.push('From Trello: ' + c.shortUrl);
    const id = safeId('t_', c.id || i);
    cards.push({
      id,
      data: card({
        title: String(c.name || 'Untitled').slice(0, 200), area, assignee, status, priority: pri,
        due: isoDay(c.due), start: isoDay(c.start), checklist: checklists.get(c.id) || [], note: notes.join('\n\n'),
        order: i * 1000, createdAt: created, updatedAt: c.dateLastActivity || created, source: 'trello',
      }),
    });
    moves.push({ id: safeId('tm_', c.id + '0'), data: { card: id, title: String(c.name || '').slice(0, 200), from: '', to: status, pTo: pri, comment: '', changes: 'Imported from Trello, list "' + (list.name || '') + '"', at: created, kind: 'created' } });
    (comments.get(c.id) || []).forEach((m, k) => {
      moves.push({ id: safeId('tc_', c.id + 'c' + k), data: { card: id, title: String(c.name || '').slice(0, 200), from: status, to: status, comment: (m.who ? m.who + ': ' : '') + m.text.slice(0, 4000), at: m.at || created, kind: 'note', changes: 'Trello comment' } });
    });
  });
  return {
    name: String(json.name || 'Imported board').slice(0, 60),
    areas,
    docs: { cards, moves },
    stats: { cards: cards.length, comments: moves.length - cards.length, skipped: json.cards.length - live.length, unmatched: [...unmatched] },
  };
}

/* ---------------- Jira (CSV) ---------------- */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
export function jiraDate(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  let m = s.match(/^(\d{1,2})\/([A-Za-z]{3})\/(\d{2,4})/);
  if (m && m[2].toLowerCase() in MON) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return localDay(new Date(y, MON[m[2].toLowerCase()], +m[1]));
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|[ T])/);
  if (m && !/T.*[+-]\d{2}:?\d{2}|Z$/.test(s)) return `${m[1]}-${m[2]}-${m[3]}`;
  return isoDay(s.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
}
const jiraTime = (v) => {
  const day = jiraDate(v);
  return day ? new Date(day + 'T09:00:00').toISOString() : new Date().toISOString();
};

export function fromJira(text, { members = [] } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error('This file has no issues in it.');
  const head = rows[0].map((h) => h.trim());
  const col = (name) => head.reduce((a, h, i) => (h.toLowerCase() === name.toLowerCase() ? [...a, i] : a), []);
  const first = (r, ...names) => { for (const n of names) for (const i of col(n)) if ((r[i] || '').trim()) return r[i].trim(); return ''; };
  const all = (r, ...names) => names.flatMap((n) => col(n).map((i) => (r[i] || '').trim())).filter(Boolean);
  if (!col('Summary').length || !col('Issue key').length) throw new Error('This file is not a Jira export. In Jira, run a search, then choose Export, Export CSV (all fields).');

  const issues = rows.slice(1).map((r) => ({
    id: first(r, 'Issue id'), key: first(r, 'Issue key'), title: first(r, 'Summary'), type: first(r, 'Issue Type'),
    status: first(r, 'Status'), cat: first(r, 'Status Category'), resolution: first(r, 'Resolution'), pri: first(r, 'Priority'),
    assignee: first(r, 'Assignee'), created: first(r, 'Created'), updated: first(r, 'Updated'),
    due: first(r, 'Due date', 'Due Date'), start: first(r, 'Custom field (Start date)', 'Start date', 'Custom field (Start Date)'),
    desc: first(r, 'Description'), parent: first(r, 'Parent', 'Parent id', 'Custom field (Epic Link)', 'Parent key'),
    tags: all(r, 'Component/s').length ? all(r, 'Component/s') : all(r, 'Labels'), comments: all(r, 'Comment'),
  })).filter((x) => x.title);

  const counts = new Map();
  for (const x of issues) for (const t of x.tags) counts.set(t, (counts.get(t) || 0) + 1);
  const { areas, keyOf, general } = pickAreas(counts);
  const ourId = new Map();
  for (const x of issues) { const id = safeId('j_', x.id || x.key); ourId.set(x.id, id); ourId.set(x.key, id); }
  const isEpic = (x) => /epic/i.test(x.type);
  const epicIds = new Set(issues.filter(isEpic).map((x) => ourId.get(x.key)));

  const cards = [];
  const moves = [];
  const unmatched = new Set();
  issues.forEach((x, i) => {
    let status = mapStatus(x.status);
    const cat = x.cat.toLowerCase();
    if (cat === 'done') status = /(won'?t|duplicate|cannot|declined|rejected)/i.test(x.resolution) ? 'dropped' : 'done';
    else if (cat === 'in progress' && status === 'todo') status = 'doing';
    else if (cat === 'to do' && (status === 'done' || status === 'doing')) status = 'todo';
    const assignee = matchMember(members, x.assignee);
    if (x.assignee && !assignee) unmatched.add(x.assignee);
    const id = ourId.get(x.key);
    const parentId = x.parent ? ourId.get(x.parent) : '';
    const parent = parentId && epicIds.has(parentId) && !isEpic(x) ? parentId : '';
    const notes = [];
    if (x.desc) notes.push(x.desc.slice(0, 8000));
    if (x.parent && !parent) notes.push('Part of ' + x.parent + ' in Jira');
    if (x.assignee && !assignee) notes.push('Jira assignee: ' + x.assignee);
    notes.push('From Jira: ' + x.key);
    const created = jiraTime(x.created);
    cards.push({
      id,
      data: card({
        title: x.title.slice(0, 200), area: x.tags.map((t) => keyOf.get(t)).find(Boolean) || general, assignee, status,
        priority: mapPriority(x.pri), due: jiraDate(x.due), start: jiraDate(x.start), type: isEpic(x) ? 'epic' : 'task', parent,
        note: notes.join('\n\n'), order: i * 1000, createdAt: created, updatedAt: x.updated ? jiraTime(x.updated) : created, source: 'jira', ext: x.key,
      }),
    });
    moves.push({ id: safeId('jm_', id + '0'), data: { card: id, title: x.title.slice(0, 200), from: '', to: status, pTo: mapPriority(x.pri), comment: '', changes: `Imported from Jira ${x.key}, status "${x.status}"`, at: created, kind: 'created' } });
    x.comments.forEach((c, k) => {
      const parts = c.split(';');
      const when = parts.length >= 3 ? jiraTime(parts[0]) : created;
      const body = parts.length >= 3 ? parts.slice(2).join(';') : c;
      moves.push({ id: safeId('jc_', id + 'c' + k), data: { card: id, title: x.title.slice(0, 200), from: status, to: status, comment: body.slice(0, 4000), at: when, kind: 'note', changes: 'Jira comment' } });
    });
  });
  return {
    name: 'Imported from Jira',
    areas,
    docs: { cards, moves },
    stats: { cards: cards.length, comments: moves.length - cards.length, skipped: rows.length - 1 - issues.length, unmatched: [...unmatched] },
  };
}

// Pick the right converter from the file name and contents.
export function convert(fileName, text, opts) {
  const t = String(text).trim();
  if (/\.json$/i.test(fileName) || t.startsWith('{')) {
    let json;
    try { json = JSON.parse(t); } catch { throw new Error('This file is not valid JSON.'); }
    return { source: 'Trello', ...fromTrello(json, opts) };
  }
  return { source: 'Jira', ...fromJira(t, opts) };
}
