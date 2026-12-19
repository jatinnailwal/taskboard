// SQLite storage using Node's built-in driver (Node 22.13+), so there is nothing to install.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  pass TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,               -- sha256 of the cookie value
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                   -- owner | admin | member
  joined_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE TABLE IF NOT EXISTS invites (
  token TEXT PRIMARY KEY,               -- sha256 of the link token
  hint TEXT NOT NULL,                   -- last 6 characters, to tell links apart
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS boards (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  areas TEXT NOT NULL,                  -- JSON array of {k, n, s, c}
  created_by TEXT,
  created_at INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS docs (
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  col TEXT NOT NULL,                    -- cards | moves | ideas | meta
  id TEXT NOT NULL,
  data TEXT NOT NULL,                   -- JSON object
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  PRIMARY KEY (board_id, col, id)
);
CREATE INDEX IF NOT EXISTS boards_ws ON boards(workspace_id);
CREATE INDEX IF NOT EXISTS members_user ON members(user_id);
`;

// Columns added after the first release. Each is added once, on start-up, if missing.
const COLUMNS = {
  users: { lang: "TEXT NOT NULL DEFAULT 'en'", tz: "TEXT NOT NULL DEFAULT ''", digest: 'INTEGER NOT NULL DEFAULT 1', digest_time: "TEXT NOT NULL DEFAULT '07:30'", alerts: 'INTEGER NOT NULL DEFAULT 1', slack: 'INTEGER NOT NULL DEFAULT 1', sso_sub: "TEXT NOT NULL DEFAULT ''" },
  boards: { hooks: "TEXT NOT NULL DEFAULT '[]'", inbox: "TEXT NOT NULL DEFAULT ''", rules: "TEXT NOT NULL DEFAULT '{}'" },
  sessions: { ua: "TEXT NOT NULL DEFAULT ''", ip: "TEXT NOT NULL DEFAULT ''", via: "TEXT NOT NULL DEFAULT ''", seen_at: 'INTEGER NOT NULL DEFAULT 0' },
  workspaces: { weekend: "TEXT NOT NULL DEFAULT '6,0'", ai_limit: 'INTEGER NOT NULL DEFAULT 0', require_sso: 'INTEGER NOT NULL DEFAULT 0', scim_hash: "TEXT NOT NULL DEFAULT ''" },
};
const EXTRA = `
-- Personal API tokens for scripts: only the SHA-256 of the token is kept. sso = made while signed in with a work account.
CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  read_only INTEGER NOT NULL DEFAULT 0,
  sso INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER NOT NULL DEFAULT 0
);
-- People an identity provider manages in a workspace through SCIM, so they can be switched off and on again.
CREATE TABLE IF NOT EXISTS scim_users (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  external_id TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (workspace_id, user_id)
);
CREATE TABLE IF NOT EXISTS digests (user_id TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (user_id, day));
CREATE TABLE IF NOT EXISTS due_alerts (board_id TEXT NOT NULL, card_id TEXT NOT NULL, due TEXT NOT NULL, PRIMARY KEY (board_id, card_id, due));
CREATE TABLE IF NOT EXISTS ai_usage (workspace_id TEXT NOT NULL, month TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (workspace_id, month));
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  workspace_id TEXT,
  user_id TEXT,
  user_name TEXT,
  action TEXT NOT NULL,
  target TEXT,
  detail TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS audit_ws ON audit(workspace_id, at);
CREATE INDEX IF NOT EXISTS boards_inbox ON boards(inbox);
CREATE TABLE IF NOT EXISTS files (
  id TEXT PRIMARY KEY,
  board_id TEXT NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  card_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  created_by TEXT
);
CREATE INDEX IF NOT EXISTS files_card ON files(board_id, card_id);
CREATE INDEX IF NOT EXISTS files_sha ON files(sha);
CREATE INDEX IF NOT EXISTS files_ws ON files(workspace_id);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL,
  board_id TEXT NOT NULL,
  card_id TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- assigned | mention | comment | moved | updated
  actor TEXT NOT NULL,                  -- name of the person who did it
  text TEXT NOT NULL,                   -- one line, e.g. Sara commented on "Budget": ...
  at INTEGER NOT NULL,
  seen INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, at);
CREATE TABLE IF NOT EXISTS password_resets (
  token TEXT PRIMARY KEY,               -- sha256 of the link token
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
-- Messages to other services (email, webhooks, Slack) waiting to be sent, or sent again after a failure.
CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,                   -- email | webhook | slack
  payload TEXT NOT NULL,                -- JSON
  tries INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'waiting', -- waiting | failed (gave up; kept for a week so it can be looked at or retried)
  next_at INTEGER NOT NULL,
  last_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, next_at);
`;

// Search: a full-text index of card text and comments, kept up to date by triggers on docs, so every way of
// saving a card (the board, imports, the example board, the intake address) is covered. Its rowid is the doc's rowid.
const CARD_BODY = (r) => `trim(IFNULL(json_extract(${r}.data,'$.note'),'') || ' ' || IFNULL(json_extract(${r}.data,'$.next'),'') || ' ' ||
    IFNULL(json_extract(${r}.data,'$.waiting'),'') || ' ' ||
    IFNULL(CASE WHEN json_type(${r}.data,'$.checklist')='array' THEN (SELECT group_concat(json_extract(value,'$.t'),' ') FROM json_each(${r}.data,'$.checklist') WHERE type='object') END,''))`;
// r names the docs row: new (in a trigger) or d (when filling the index), with from = 'FROM docs d'.
const ADD = (r, from = '') => `
    INSERT INTO search(rowid,title,body,board_id,card_id,col) SELECT ${r}.rowid, IFNULL(json_extract(${r}.data,'$.title'),''), ${CARD_BODY(r)}, ${r}.board_id, ${r}.id, 'cards' ${from} WHERE ${r}.col='cards';
    INSERT INTO search(rowid,title,body,board_id,card_id,col) SELECT ${r}.rowid, '', json_extract(${r}.data,'$.comment'), ${r}.board_id, CAST(json_extract(${r}.data,'$.card') AS TEXT), 'moves' ${from}
      WHERE ${r}.col='moves' AND json_type(${r}.data,'$.comment')='text' AND json_extract(${r}.data,'$.comment')<>'';`;
const SEARCH = `
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(title, body, board_id UNINDEXED, card_id UNINDEXED, col UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
CREATE TRIGGER IF NOT EXISTS search_add AFTER INSERT ON docs WHEN new.col IN ('cards','moves') BEGIN ${ADD('new')}
END;
CREATE TRIGGER IF NOT EXISTS search_change AFTER UPDATE ON docs WHEN old.col IN ('cards','moves') BEGIN
    DELETE FROM search WHERE rowid=old.rowid; ${ADD('new')}
END;
CREATE TRIGGER IF NOT EXISTS search_drop AFTER DELETE ON docs WHEN old.col IN ('cards','moves') BEGIN
    DELETE FROM search WHERE rowid=old.rowid;
END;
`;
// Fills the index for cards saved before search existed.
function fillSearch(db) {
  if (db.prepare('SELECT 1 FROM search LIMIT 1').get() || !db.prepare("SELECT 1 FROM docs WHERE col IN ('cards','moves') LIMIT 1").get()) return;
  db.exec(ADD('d', 'FROM docs d'));
}

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  for (const [table, cols] of Object.entries(COLUMNS)) {
    const have = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    for (const [name, type] of Object.entries(cols)) if (!have.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
  }
  db.exec(EXTRA);
  // The columns were merged (December 2026): "To sort" cards go to To do and "On hold" cards to Waiting.
  // An on-hold card keeps an empty "Waiting on", which is how the board tells the two apart.
  db.exec(`UPDATE docs SET data=json_set(data,'$.status',CASE json_extract(data,'$.status') WHEN 'sort' THEN 'todo' ELSE 'waiting' END)
    WHERE col='cards' AND json_extract(data,'$.status') IN ('sort','hold')`);
  db.exec(SEARCH);
  fillSearch(db);
  return db;
}

// Run fn inside a transaction; roll back if it throws.
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
