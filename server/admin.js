// Command-line admin tasks, run on the server:
//   npm run admin -- reset-password someone@example.com
//   npm run admin -- users
import { join, dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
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
} else if (cmd === 'users') {
  for (const u of db.prepare('SELECT email,name,created_at FROM users ORDER BY created_at').all()) {
    console.log(`${u.email}\t${u.name}\t${new Date(u.created_at).toISOString().slice(0, 10)}`);
  }
} else {
  console.log('Usage:\n  npm run admin -- reset-password <email>\n  npm run admin -- users\n  npm run admin -- backup');
}
