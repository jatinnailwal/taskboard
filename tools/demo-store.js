// Stand-in for public/js/store.js used only by the preview page (tools/build_demo.py).
// Same API as the real data layer, but everything lives in this browser with sample data:
// no server, no sign-in, no AI, no email, no file storage.
(function () {
  'use strict';
  const KEY = 'tb_demo_v1';
  const COLS = ['cards', 'moves', 'ideas', 'meta'];
  const pad = (n) => String(n).padStart(2, '0');
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const at = (n, h = 9) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  let lang = 'en';
  try { lang = localStorage.getItem('tb_lang') === 'ar' ? 'ar' : 'en'; } catch (_) {}

  const MEMBERS = [
    { id: 'u1', name: 'Sam Taylor', email: 'sam@example.com', role: 'owner' },
    { id: 'u2', name: 'Sara Khan', email: 'sara@example.com', role: 'member' },
    { id: 'u3', name: 'Omar Ali', email: 'omar@example.com', role: 'member' },
    { id: 'u4', name: 'Priya Nair', email: 'priya@example.com', role: 'viewer' },
  ];
  const ME = { id: 'u1', name: 'Sam Taylor', email: 'sam@example.com', lang, tz: 'Asia/Dubai', digest: true, digestTime: '07:30', alerts: true };
  const AREAS = [
    { k: 'planning', n: 'Planning', s: 'Planning', c: '#1f5fd6' },
    { k: 'delivery', n: 'Delivery', s: 'Delivery', c: '#0f8a7e' },
    { k: 'ops', n: 'Operations', s: 'Ops', c: '#c25e00' },
    { k: 'people', n: 'People', s: 'People', c: '#6a4bc4' },
    { k: 'admin', n: 'Admin', s: 'Admin', c: '#64748b' },
  ];

  function seed() {
    const cards = {};
    const moves = {};
    let m = 0;
    const base = { area: 'planning', assignee: '', status: 'todo', priority: '', due: '', start: '', remind: '', repeat: '', type: 'task', parent: '', next: '', waiting: '', checklist: [], note: '', asOf: '', source: 'added', idea: '', files: [] };
    const add = (id, made, k, by = 'u1') => {
      cards[id] = { ...base, ...k, order: Object.keys(cards).length * 1000, createdAt: at(made), updatedAt: at(k.touched ?? made), _by: by };
      delete cards[id].touched;
      moves['m' + ++m] = { card: id, title: k.title, from: '', to: k.created || 'todo', pTo: k.priority || '', comment: '', at: at(made), kind: 'created', _by: by };
      delete cards[id].created;
    };
    const mv = (id, from, to, n, comment = '', by = 'u1') => { moves['m' + ++m] = { card: id, title: cards[id].title, from, to, comment, at: at(n, 11), kind: 'move', _by: by }; };
    const note = (id, n, comment, by) => { moves['m' + ++m] = { card: id, title: cards[id].title, from: cards[id].status, to: cards[id].status, comment, at: at(n, 15), kind: 'note', _by: by }; };

    add('e1', -21, { title: 'Self-serve analytics for sales', type: 'epic', status: 'doing', area: 'planning', assignee: 'u1', priority: 'P1', due: day(30), touched: -2 });
    add('c1', -9, { title: 'Q1 revenue dashboard refresh', status: 'doing', area: 'delivery', assignee: 'u1', priority: 'P1', due: day(2), next: 'Validate the bookings join with finance', note: 'Finance wants margin by sales channel this time.', checklist: [{ t: 'Pull November data', d: true }, { t: 'Rebuild the margin view', d: false }, { t: 'Review with finance', d: false }], touched: -1 });
    mv('c1', 'todo', 'doing', -6, 'Started after the finance sync');
    note('c1', -1, 'Finance confirmed the channel split, so we can go ahead with the new view.', 'u2');
    add('c2', -12, { title: 'Budget 2027 draft', status: 'doing', area: 'planning', assignee: 'u3', priority: 'P2', due: day(12), next: 'Collect department inputs', touched: -3 }, 'u3');
    mv('c2', 'todo', 'doing', -4, '', 'u3');
    add('c3', -10, { title: 'Supplier contract review', status: 'waiting', area: 'ops', assignee: 'u1', priority: 'P1', due: day(1), waiting: 'Legal', touched: -3 });
    mv('c3', 'doing', 'waiting', -3, 'Sent to Legal for review');
    add('c4', -5, { title: 'Monthly KPI pack', status: 'todo', area: 'delivery', assignee: 'u2', priority: 'P0', due: day(0), next: 'Pull the numbers', touched: -1 }, 'u2');
    note('c4', -1, 'Leadership asked for this by end of day.', 'u1');
    add('c5', -8, { title: 'Hiring plan for two analysts', status: 'todo', area: 'people', assignee: 'u1', priority: 'P2', due: day(8), touched: -2 });
    add('c6', -7, { title: 'Customer churn deep dive', status: 'todo', area: 'delivery', assignee: 'u3', priority: 'P1', due: day(5), parent: 'e1', touched: -2 }, 'u3');
    add('c7', -20, { title: 'Data quality checks for the hotel feed', status: 'todo', area: 'ops', touched: -20 });
    add('c8', -2, { title: 'Review the BI tool licences', status: 'todo', area: 'admin', assignee: 'u2', touched: -2 }, 'u2');
    add('c9', -15, { title: 'Team offsite agenda', status: 'waiting', area: 'people', assignee: 'u1', priority: 'P3', touched: -6 });
    add('c10', -14, { title: 'Close November reporting', status: 'done', area: 'delivery', assignee: 'u2', touched: -3 }, 'u2');
    mv('c10', 'doing', 'done', -3, 'Sent to the leadership team', 'u2');
    add('c11', -13, { title: 'Refresh the weekly bookings report', status: 'done', area: 'delivery', assignee: 'u1', touched: -6 });
    mv('c11', 'doing', 'done', -6, 'Automated, so it now refreshes every Monday');
    add('c12', -6, { title: 'Train sales leads on the new dashboards', status: 'todo', area: 'people', assignee: 'u2', parent: 'e1', due: day(20), touched: -2 }, 'u2');
    add('c13', -11, { title: 'Set up row-level security in the BI tool', status: 'doing', area: 'ops', assignee: 'u3', parent: 'e1', priority: 'P2', due: day(9), touched: -1 }, 'u3');
    mv('c13', 'todo', 'doing', -5, '', 'u3');
    add('c14', -25, { title: 'Old Excel macro clean-up', status: 'dropped', area: 'admin', touched: -10 });
    mv('c14', 'todo', 'dropped', -10, 'Replaced by the new pipeline');
    return { cards, moves, ideas: {}, meta: {} };
  }

  let data;
  try { data = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { data = null; }
  if (!data || !data.cards) data = seed();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (_) {} };
  save();

  const cache = Object.fromEntries(COLS.map((c) => [c, new Map(Object.entries(data[c] || {}))]));
  const persist = (col) => { data[col] = Object.fromEntries(cache[col]); save(); };
  const colSubs = Object.fromEntries(COLS.map((c) => [c, new Set()]));
  const docSubs = new Map();
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const later = (fn) => Promise.resolve().then(fn);
  const genId = () => 'd' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  const colSnap = (col) => { const docs = [...cache[col]].map(([id, d]) => ({ id, exists: true, data: () => clone(d) })); return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false } }; };
  const docSnap = (col, id) => { const d = cache[col].get(id); return { id, exists: d !== undefined, data: () => clone(d) }; };
  function emit(col, id) {
    for (const fn of colSubs[col]) later(() => fn(colSnap(col)));
    for (const [key, set] of docSubs) { const [c, d] = key.split('/'); if (c === col && (id === undefined || d === id)) for (const fn of set) later(() => fn(docSnap(c, d))); }
  }
  function docRef(col, id) {
    return {
      id, path: col + '/' + id,
      async set(v) { cache[col].set(id, { ...clone(v), _by: ME.id }); persist(col); emit(col, id); },
      async update(p) { const cur = cache[col].get(id); if (!cur) throw Object.assign(new Error('That item no longer exists.'), { code: 'not_found' }); cache[col].set(id, { ...cur, ...clone(p), _by: ME.id }); persist(col); emit(col, id); },
      async delete() { cache[col].delete(id); persist(col); emit(col, id); },
      async get() { return docSnap(col, id); },
      onSnapshot(cb) { const k = col + '/' + id; if (!docSubs.has(k)) docSubs.set(k, new Set()); docSubs.get(k).add(cb); later(() => cb(docSnap(col, id))); return () => docSubs.get(k).delete(cb); },
    };
  }
  const db = {
    collection: (col) => ({
      doc: (id) => docRef(col, id || genId()),
      async add(v) { const r = docRef(col, genId()); await r.set(v); return r; },
      onSnapshot(cb) { colSubs[col].add(cb); later(() => cb(colSnap(col))); return () => colSubs[col].delete(cb); },
    }),
    doc: (path) => { const [c, i] = String(path).split('/'); return docRef(c, i); },
  };

  const NOT_HERE = "That isn't available in this preview. It works in the full app.";
  window.TB_API = async (method, path, body) => {
    if (path === '/api/auth/logout') { try { localStorage.removeItem(KEY); } catch (_) {} return { ok: true }; }
    if (path === '/api/me' && method === 'PATCH') return { ok: true };
    if (path === '/api/notifications') return { items: [], unseen: 0 };
    if (path === '/api/notifications/seen') return { ok: true };
    if (/\/invites$/.test(path) && method === 'POST') return { token: 'preview-only-link', role: (body && body.role) || 'member', days: 7 };
    throw new Error(NOT_HERE);
  };
  // Uploads and file links go to the server in the full app.
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, opts) => (String(url).startsWith('/api/')
    ? Promise.resolve(new Response(JSON.stringify({ error: "Files can't be added in this preview. They work in the full app." }), { status: 501, headers: { 'content-type': 'application/json' } }))
    : realFetch(url, opts));

  window.claude = {
    async use(name) {
      if (name === 'db') return db;
      if (name === 'downloads') return { async save() { return { ok: false }; } };
      return null;
    },
  };
  function boot() {
    window.__BOARD = { id: 'preview', name: 'Team board', areas: AREAS, workspaceId: 'w1' };
    window.__ME = ME;
    window.__MEMBERS = MEMBERS;
    window.__WS = { id: 'w1', name: 'Data & Analytics', role: 'owner', weekend: '6,0' };
    window.__AI = false;
    window.__APP = 'Taskboard';
    window.__FILES = { maxFileMb: 25 };
    window.__BOARDS = [{ id: 'preview', name: 'Team board' }];
    window.__startBoard();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
