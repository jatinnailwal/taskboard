// Client data layer for the board page.
// Gives the board a small Firestore-style API (collection/doc, set/update/delete, onSnapshot)
// backed by the server's REST API, with live updates from other people over server-sent events.
// Writes show up on screen at once and are sent to the server in the background.
(function () {
  'use strict';
  const boardId = (location.pathname.match(/^\/b\/([A-Za-z0-9_-]+)/) || [])[1];
  const clientId = Math.random().toString(36).slice(2) + Date.now().toString(36);
  const COLS = ['cards', 'moves', 'ideas', 'meta'];
  const cache = Object.fromEntries(COLS.map((c) => [c, new Map()]));
  const colSubs = Object.fromEntries(COLS.map((c) => [c, new Set()]));
  const docSubs = new Map(); // "col/id" -> Set(fn)
  let me = null;
  let loaded = false;
  const errorSubs = new Set();

  async function api(method, path, body) {
    const res = await fetch(path, {
      method,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'x-client-id': clientId },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 401) {
      location.href = '/?next=' + encodeURIComponent(location.pathname + location.search + location.hash);
      throw Object.assign(new Error('Please sign in.'), { code: 'signed_out' });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong.'), { status: res.status });
    return data;
  }
  window.TB_API = api;

  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const genId = () => {
    const a = new Uint8Array(15);
    crypto.getRandomValues(a);
    return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_');
  };
  const colSnap = (col) => {
    const docs = [...cache[col]].map(([id, data]) => ({ id, exists: true, data: () => clone(data) }));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: !loaded } };
  };
  const docSnap = (col, id) => {
    const d = cache[col].get(id);
    return { id, exists: d !== undefined, data: () => clone(d) };
  };
  const later = (fn) => Promise.resolve().then(fn);

  function emit(col, id) {
    for (const fn of colSubs[col]) later(() => fn(colSnap(col)));
    for (const [key, set] of docSubs) {
      const [c, d] = key.split('/');
      if (c === col && (id === undefined || d === id)) for (const fn of set) later(() => fn(docSnap(c, d)));
    }
  }
  const emitAll = () => COLS.forEach((c) => emit(c));

  async function loadAll() {
    const all = await api('GET', `/api/boards/${boardId}/docs`);
    for (const c of COLS) {
      cache[c].clear();
      for (const item of all[c] || []) cache[c].set(item.id, item.data);
    }
    loaded = true;
    emitAll();
  }

  // When a write fails, reload from the server so the screen matches what was saved.
  async function write(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e.code !== 'signed_out') loadAll().catch(() => {});
      throw e;
    }
  }

  function docRef(col, id) {
    if (!COLS.includes(col)) throw new Error('Unknown collection ' + col);
    const url = `/api/boards/${boardId}/docs/${col}/${encodeURIComponent(id)}`;
    return {
      id,
      path: col + '/' + id,
      async set(data) {
        const v = { ...clone(data), _by: me && me.id };
        cache[col].set(id, v);
        emit(col, id);
        await write(() => api('PUT', url, v));
      },
      async update(patch) {
        const cur = cache[col].get(id);
        if (!cur) throw Object.assign(new Error('That item no longer exists. Someone may have deleted it.'), { code: 'not_found' });
        cache[col].set(id, { ...cur, ...clone(patch), _by: me && me.id });
        emit(col, id);
        await write(() => api('PATCH', url, patch));
      },
      async delete() {
        cache[col].delete(id);
        emit(col, id);
        await write(() => api('DELETE', url, {}));
      },
      async get() { return docSnap(col, id); },
      onSnapshot(cb, onErr) {
        const key = col + '/' + id;
        if (!docSubs.has(key)) docSubs.set(key, new Set());
        docSubs.get(key).add(cb);
        if (onErr) errorSubs.add(onErr);
        if (loaded) later(() => cb(docSnap(col, id)));
        return () => { docSubs.get(key).delete(cb); errorSubs.delete(onErr); };
      },
    };
  }

  const db = {
    collection(col) {
      return {
        doc: (id) => docRef(col, id || genId()),
        async add(data) { const ref = docRef(col, genId()); await ref.set(data); return ref; },
        onSnapshot(cb, onErr) {
          colSubs[col].add(cb);
          if (onErr) errorSubs.add(onErr);
          if (loaded) later(() => cb(colSnap(col)));
          return () => { colSubs[col].delete(cb); errorSubs.delete(onErr); };
        },
      };
    },
    doc(path) {
      const [col, id] = String(path).split('/');
      return docRef(col, id);
    },
  };

  // Who else is here: the server gives this page's live connection an id (op 'hello'); the page says which
  // card it has open with window.TB_HERE(cardId), and everyone's list arrives as a 'tb:here' event.
  let sid = '', hereCard = '';
  function sendHere() {
    if (sid) api('POST', `/api/boards/${boardId}/here`, { sid, card: hereCard }).catch(() => {});
  }
  window.TB_HERE = (card) => {
    card = card || '';
    if (card === hereCard) return;
    hereCard = card;
    sendHere();
  };

  function listen() {
    let broken = false;
    const es = new EventSource(`/api/boards/${boardId}/stream`);
    es.onopen = () => {
      if (broken) { broken = false; loadAll().catch(() => {}); }
      document.documentElement.classList.remove('tb-offline');
    };
    es.onerror = () => {
      broken = true;
      document.documentElement.classList.add('tb-offline');
    };
    es.onmessage = (m) => {
      let ev;
      try { ev = JSON.parse(m.data); } catch { return; }
      if (ev.op === 'reload') return loadAll().catch(() => {});
      if (ev.op === 'gone') { location.href = '/?gone=1'; return; }
      if (ev.op === 'removed') { es.close(); location.href = '/'; return; }
      if (ev.op === 'notify') { window.dispatchEvent(new CustomEvent('tb:notify')); return; }
      if (ev.op === 'hello') { sid = ev.sid; if (hereCard) sendHere(); return; }
      if (ev.op === 'here') { window.dispatchEvent(new CustomEvent('tb:here', { detail: ev.people || [] })); return; }
      if (ev.op === 'board') {
        const areasChanged = JSON.stringify(ev.board.areas) !== JSON.stringify(window.__BOARD.areas);
        window.__BOARD.name = ev.board.name;
        if (ev.board.rules) window.__BOARD.rules = ev.board.rules;
        if (areasChanged) { location.reload(); return; }
        window.dispatchEvent(new CustomEvent('tb:board'));
        return;
      }
      if (ev.src === clientId || !COLS.includes(ev.col)) return;
      if (ev.op === 'set') cache[ev.col].set(ev.id, ev.data);
      if (ev.op === 'delete') cache[ev.col].delete(ev.id);
      emit(ev.col, ev.id);
      window.dispatchEvent(new CustomEvent('tb:remote', { detail: ev }));
    };
  }

  const downloads = {
    async save({ filename, data, mimeType }) {
      const blob = data instanceof Blob ? data : new Blob([data], { type: mimeType || 'application/octet-stream' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename || 'download';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      return { ok: true };
    },
  };

  const blobToB64 = (b) => new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res({ media_type: b.type || 'image/png', data: String(r.result).split(',')[1] });
    r.onerror = rej;
    r.readAsDataURL(b);
  });

  const sampler = {
    async limits() { return { images: true }; },
    // One of the board's AI tasks (server/prompts.js): the server writes the instructions around `input`.
    async task(task, input, opts = {}) {
      const images = [];
      for (const b of opts.images || []) images.push(await blobToB64(b));
      const ctl = new AbortController();
      if (opts.signal) opts.signal.addEventListener('abort', () => ctl.abort());
      try {
        const res = await fetch('/api/ai', {
          method: 'POST',
          credentials: 'same-origin',
          signal: ctl.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ task, input, images, boardId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw Object.assign(new Error(data.error || 'The AI request failed.'), { code: res.status === 503 ? 'sampling_disabled' : 'failed' });
        return data.result;
      } catch (e) {
        if (e.name === 'AbortError') throw Object.assign(new Error('Stopped.'), { code: 'cancelled' });
        throw e;
      }
    },
  };

  window.claude = {
    async use(name) {
      if (name === 'db') return db;
      if (name === 'downloads') return downloads;
      if (name === 'sample') return window.__AI ? sampler : null;
      return null;
    },
  };

  async function boot() {
    if (!boardId) { location.href = '/'; return; }
    let info;
    try {
      info = await api('GET', `/api/boards/${boardId}`);
    } catch (e) {
      if (e.code === 'signed_out') return;
      if (!navigator.onLine || e instanceof TypeError) {
        document.body.innerHTML = '<main style="font:16px system-ui;padding:48px;max-width:560px;margin:auto"><h1>You\'re offline</h1><p>Reconnect to the internet to see this board. Nothing you did is lost.</p><p><a href="">Try again</a></p></main>';
        return;
      }
      document.body.innerHTML = '<main style="font:16px system-ui;padding:48px;max-width:560px;margin:auto"><h1>Board not found</h1><p>It may have been deleted, or you are not a member of its workspace.</p><p><a href="/">Go to your boards</a></p></main>';
      return;
    }
    me = info.me;
    if (window.TB_I18N && me.lang && me.lang !== window.TB_I18N.lang) { window.TB_I18N.set(me.lang); return; }
    window.__BOARD = info.board;
    window.__ME = info.me;
    window.__MEMBERS = info.members;
    window.__WS = info.workspace;
    window.__AI = info.ai;
    window.__APP = info.appName;
    window.__FILES = info.files || { maxFileMb: 25 };
    window.__BOARDS = info.boards || [];
    await loadAll();
    listen();
    window.__startBoard();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
