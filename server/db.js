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
  boards: { hooks: "TEXT NOT NULL DEFAULT '[]'", inbox: "TEXT NOT NULL DEFAULT ''" },
  workspaces: { weekend: "TEXT NOT NULL DEFAULT '6,0'", ai_limit: 'INTEGER NOT NULL DEFAULT 0' },
};
const EXTRA = `
CREATE TABLE IF NOT EXISTS digests (user_id TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (user_id, day));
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
`;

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
