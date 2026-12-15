// Messages to other services (email, webhooks, Slack). Each one is saved first and sent straight away. If sending
// fails, it is tried again after 30 seconds, then 1, 2, 4 and 8 minutes. After 6 tries it is marked failed and kept
// for a week, so an admin can see why (npm run admin -- status) and send it again (npm run admin -- retry).
// Because messages are saved before sending, nothing waiting is lost when the app restarts.
import { log } from './log.js';

export const MAX_TRIES = 6;
const FIRST_WAIT_MS = 30_000;
const KEEP_FAILED_MS = 7 * 86400_000;

export function makeQueue(db) {
  const handlers = {};
  const running = new Set();
  const insert = db.prepare('INSERT INTO jobs(kind,payload,next_at,created_at) VALUES(?,?,?,?)');
  const done = db.prepare('DELETE FROM jobs WHERE id=?');
  const again = db.prepare('UPDATE jobs SET tries=?, next_at=?, status=?, last_error=? WHERE id=?');
  const due = db.prepare("SELECT * FROM jobs WHERE status='waiting' AND next_at<=? ORDER BY next_at LIMIT 25");

  async function run(job) {
    if (running.has(job.id)) return;
    running.add(job.id);
    const fn = handlers[job.kind];
    try {
      if (!fn) throw Object.assign(new Error(`Nothing sends "${job.kind}" messages`), { permanent: true });
      await fn(JSON.parse(job.payload));
      done.run(job.id);
    } catch (e) {
      const tries = job.tries + 1;
      const give = e.permanent || tries >= MAX_TRIES;
      again.run(tries, Date.now() + FIRST_WAIT_MS * 2 ** (tries - 1), give ? 'failed' : 'waiting', String(e.message || e).slice(0, 300), job.id);
      log(give ? 'error' : 'warn', give ? `${job.kind} message failed, giving up` : `${job.kind} message failed, will try again`, { job: job.id, tries, error: String(e.message || e).slice(0, 300) });
    } finally {
      running.delete(job.id);
    }
  }

  let lastClean = 0;
  return {
    // What sends each kind of message. fn may throw; set err.permanent = true when trying again can't help.
    handle(kind, fn) { handlers[kind] = fn; },
    // Save a message and start sending it now. The first try starts before add() returns.
    add(kind, payload) {
      const now = Date.now();
      const id = Number(insert.run(kind, JSON.stringify(payload), now, now).lastInsertRowid);
      run({ id, kind, payload: JSON.stringify(payload), tries: 0 });
      return id;
    },
    // Send what is due. Called every few seconds; returns when this round is done.
    async tick(now = Date.now()) {
      if (now - lastClean > 3600_000) { lastClean = now; db.prepare("DELETE FROM jobs WHERE status='failed' AND created_at<?").run(now - KEEP_FAILED_MS); }
      await Promise.all(due.all(now).map(run));
    },
    start(everyMs = 5000) { return setInterval(() => { this.tick().catch((e) => log('error', 'queue tick failed', { error: e.message })); }, everyMs).unref(); },
    counts() {
      const r = db.prepare("SELECT status, COUNT(*) n, MIN(created_at) oldest FROM jobs GROUP BY status").all();
      const by = Object.fromEntries(r.map((x) => [x.status, x]));
      return { waiting: by.waiting ? by.waiting.n : 0, failed: by.failed ? by.failed.n : 0, oldestWaiting: by.waiting ? by.waiting.oldest : null };
    },
  };
}
