// The merged columns (December 2026): "To sort" cards are now in To do, and "On hold" cards in Waiting.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db.js';
import { normStatus, STATUS_NAMES } from '../server/notify.js';

test('an older database moves To sort and On hold cards when it opens, and keeps the history as it was', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tb-cols-'));
  const file = join(dir, 'tb.db');
  let db = openDb(file);
  db.exec('PRAGMA foreign_keys = OFF');
  const put = db.prepare('INSERT INTO docs(board_id,col,id,data,updated_at,updated_by) VALUES(?,?,?,?,?,?)');
  put.run('b1', 'cards', 'a', JSON.stringify({ title: 'Renew the lease', status: 'sort' }), 1, 'u');
  put.run('b1', 'cards', 'b', JSON.stringify({ title: 'Team offsite', status: 'hold' }), 1, 'u');
  put.run('b1', 'cards', 'c', JSON.stringify({ title: 'Weekly report', status: 'doing' }), 1, 'u');
  put.run('b1', 'moves', 'm', JSON.stringify({ card: 'b', from: 'todo', to: 'hold', kind: 'move' }), 1, 'u');
  db.close();
  db = openDb(file);
  const st = Object.fromEntries(db.prepare("SELECT id, json_extract(data,'$.status') AS s FROM docs WHERE col='cards'").all().map((r) => [r.id, r.s]));
  assert.deepEqual(st, { a: 'todo', b: 'waiting', c: 'doing' });
  assert.equal(JSON.parse(db.prepare("SELECT data FROM docs WHERE col='moves'").get().data).to, 'hold');
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('old column names are read as the new columns, and old history still has a name', () => {
  assert.deepEqual(['sort', 'hold', 'todo', 'doing', 'waiting', 'done', 'dropped'].map(normStatus), ['todo', 'waiting', 'todo', 'doing', 'waiting', 'done', 'dropped']);
  assert.equal(STATUS_NAMES.todo, 'To do');
  assert.equal(STATUS_NAMES.waiting, 'Waiting');
  assert.equal(STATUS_NAMES.done, 'Done');
  assert.equal(STATUS_NAMES.hold, 'On hold');
});
