// Command-line admin tasks, run on the server:
//   npm run admin -- reset-password someone@example.com
//   npm run admin -- users
//   npm run admin -- status          accounts, boards, database size, messages waiting or failed
//   npm run admin -- retry           send the failed messages again (email, webhooks, Slack)
import { join, dirname } from 'node:path';
import { mkdirSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { hashPassword, token } from './auth.js';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const db = openDb(process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db'));
const [cmd, arg] = process.argv.slice(2);

if (cmd === 'reset-password' && arg) {
  const u = db.prepare('SELECT id FROM users WHERE email=?').get(arg.toLowerCase());
  if (!u) { console.error('No account with that email.'); process.exit(1); }
  const pw = token(9);
  db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPassword(pw), u.id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  console.log(`New temporary password for ${arg}: ${pw}\nAsk them to change it under their name menu after signing in.`);
} else if (cmd === 'backup') {
  const dir = process.env.BACKUP_DIR || join(dirname(process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db')), 'backups');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `taskboard-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23)}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  console.log(`Backup written to ${file}`);
} else if (cmd === 'status') {
  const n = (sql) => db.prepare(sql).get().n;
  const file = process.env.DB_FILE || join(ROOT, 'data', 'taskboard.db');
  const mb = (f) => (existsSync(f) ? statSync(f).size / 1e6 : 0);
  console.log(`Accounts: ${n('SELECT COUNT(*) n FROM users')}   Workspaces: ${n('SELECT COUNT(*) n FROM workspaces')}   Boards: ${n('SELECT COUNT(*) n FROM boards WHERE archived=0')}`);
  console.log(`Database: ${(mb(file) + mb(file + '-wal')).toFixed(1)} MB (${file})`);
  console.log(`Signed-in devices: ${db.prepare('SELECT COUNT(*) n FROM sessions WHERE expires_at>?').get(Date.now()).n}`);
  const jobs = db.prepare('SELECT status, kind, COUNT(*) n FROM jobs GROUP BY status, kind').all();
  console.log(jobs.length ? 'Messages:\n' + jobs.map((j) => `  ${j.n} ${j.kind} ${j.status}`).join('\n') : 'Messages: nothing waiting or failed');
  for (const j of db.prepare("SELECT id, kind, tries, last_error, created_at FROM jobs WHERE status='failed' ORDER BY id DESC LIMIT 10").all()) {
    console.log(`  failed #${j.id} ${j.kind}, ${new Date(j.created_at).toISOString().slice(0, 16).replace('T', ' ')}, ${j.tries} tries: ${j.last_error}`);
  }
} else if (cmd === 'retry') {
  const r = db.prepare("UPDATE jobs SET status='waiting', tries=0, next_at=? WHERE status='failed'").run(Date.now());
  console.log(r.changes ? `${r.changes} failed message(s) will be sent again within a few seconds, if the app is running.` : 'There are no failed messages.');
} else if (cmd === 'users') {
  for (const u of db.prepare('SELECT email,name,created_at FROM users ORDER BY created_at').all()) {
    console.log(`${u.email}\t${u.name}\t${new Date(u.created_at).toISOString().slice(0, 10)}`);
  }
} else {
  console.log('Usage:\n  npm run admin -- reset-password <email>\n  npm run admin -- users\n  npm run admin -- backup\n  npm run admin -- status\n  npm run admin -- retry');
}
