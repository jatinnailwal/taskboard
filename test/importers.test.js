// Trello and Jira import conversion: node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromTrello, fromJira, parseCsv, jiraDate, mapStatus, convert } from '../public/js/importers.js';

const members = [{ id: 'u1', name: 'Sara Khan', email: 'sara@example.com' }, { id: 'u2', name: 'Omar Ali', email: 'omar@example.com' }];

const trello = {
  name: 'Marketing launch',
  lists: [{ id: 'L1', name: 'Backlog' }, { id: 'L2', name: 'Doing' }, { id: 'L3', name: 'Done' }, { id: 'L4', name: 'Old', closed: true }],
  labels: [{ id: 'b1', name: 'Design', color: 'purple' }, { id: 'b2', name: 'Urgent', color: 'red' }, { id: 'b3', name: 'Copy', color: 'blue' }],
  members: [{ id: 'm1', fullName: 'Sara Khan', username: 'sarak' }, { id: 'm2', fullName: 'Guest Person', username: 'guest' }],
  cards: [
    { id: '5f1a2b3c4d5e6f7a8b9c0d1e', name: 'Landing page design', idList: 'L2', pos: 2, labels: [{ id: 'b1', name: 'Design', color: 'purple' }, { id: 'b2', name: 'Urgent', color: 'red' }], idMembers: ['m1'], due: '2026-12-20T09:00:00.000Z', desc: 'Hero and pricing sections', dateLastActivity: '2026-12-10T10:00:00.000Z' },
    { id: '5f1a2b3c4d5e6f7a8b9c0d1f', name: 'Write launch email', idList: 'L1', pos: 1, idLabels: ['b3'], idMembers: ['m2'] },
    { id: '5f1a2b3c4d5e6f7a8b9c0d20', name: 'Pick a date', idList: 'L1', pos: 3, idLabels: [], idMembers: [], dueComplete: true },
    { id: '5f1a2b3c4d5e6f7a8b9c0d21', name: 'Archived card', idList: 'L1', closed: true },
    { id: '5f1a2b3c4d5e6f7a8b9c0d22', name: 'In closed list', idList: 'L4' },
  ],
  checklists: [{ id: 'c1', idCard: '5f1a2b3c4d5e6f7a8b9c0d1e', checkItems: [{ name: 'Wireframe', state: 'complete', pos: 1 }, { name: 'Visuals', state: 'incomplete', pos: 2 }] }],
  actions: [{ type: 'commentCard', date: '2026-12-11T08:00:00.000Z', data: { text: 'Looks good', card: { id: '5f1a2b3c4d5e6f7a8b9c0d1e' } }, memberCreator: { fullName: 'Sara Khan' } }],
};

test('Trello: lists, labels, people, dates, checklists and comments come across', () => {
  const out = fromTrello(trello, { members });
  assert.equal(out.name, 'Marketing launch');
  assert.equal(out.stats.cards, 3);
  assert.equal(out.stats.skipped, 2);
  assert.deepEqual(out.areas.map((a) => a.n), ['Design', 'Copy', 'General']);
  const byTitle = Object.fromEntries(out.docs.cards.map((c) => [c.data.title, c.data]));
  const lp = byTitle['Landing page design'];
  assert.equal(lp.status, 'doing');
  assert.equal(lp.priority, 'P0');
  assert.equal(lp.area, 'design');
  assert.equal(lp.assignee, 'u1');
  assert.equal(lp.due, '2026-12-20');
  assert.deepEqual(lp.checklist, [{ t: 'Wireframe', d: true }, { t: 'Visuals', d: false }]);
  assert.match(lp.note, /Hero and pricing/);
  assert.equal(byTitle['Write launch email'].status, 'sort');
  assert.equal(byTitle['Write launch email'].assignee, '');
  assert.match(byTitle['Write launch email'].note, /Trello members: Guest Person/);
  assert.equal(byTitle['Pick a date'].status, 'done');
  assert.deepEqual(out.stats.unmatched, ['Guest Person']);
  const comment = out.docs.moves.find((m) => m.data.kind === 'note');
  assert.equal(comment.data.comment, 'Sara Khan: Looks good');
  for (const c of [...out.docs.cards, ...out.docs.moves]) assert.match(c.id, /^[A-Za-z0-9_-]{1,64}$/);
});

const jiraCsv = [
  'Summary,Issue key,Issue id,Issue Type,Status,Status Category,Resolution,Priority,Assignee,Created,Updated,Due date,Labels,Labels,Description,Parent,Comment,Comment',
  'Payments revamp,PAY-1,1001,Epic,In Progress,In Progress,,High,Omar Ali,01/Dec/26 9:00 AM,10/Dec/26 2:00 PM,,payments,,"Big one, with a comma",,,',
  'Card form,PAY-2,1002,Story,To Do,To Do,,Highest,Sara Khan,02/Dec/26 10:00 AM,02/Dec/26 10:00 AM,20/Dec/26,payments,frontend,"Line one',
  'line two",1001,"03/Dec/26 11:00 AM;557058:abc;Please check ""edge"" cases",',
  'Old bug,PAY-3,1003,Bug,Closed,Done,Won\'t Do,Low,Someone Else,05/Nov/26 9:00 AM,06/Nov/26 9:00 AM,,,,,,,',
  'Fix flaky test,PAY-4,1004,Sub-task,Blocked,In Progress,,Medium,,07/Dec/26 9:00 AM,07/Dec/26 9:00 AM,2026-12-22,backend,,,1002,,',
].join('\n');

test('CSV parser handles quotes, commas and line breaks inside fields', () => {
  const rows = parseCsv(jiraCsv);
  assert.equal(rows.length, 5);
  assert.equal(rows[2][14], 'Line one\nline two');
  assert.equal(rows[2][16], '03/Dec/26 11:00 AM;557058:abc;Please check "edge" cases');
});

test('Jira: status, priority, epics, labels, people, dates and comments come across', () => {
  const out = fromJira(jiraCsv, { members });
  assert.equal(out.stats.cards, 4);
  const by = Object.fromEntries(out.docs.cards.map((c) => [c.data.ext, c.data]));
  assert.equal(by['PAY-1'].type, 'epic');
  assert.equal(by['PAY-1'].status, 'doing');
  assert.equal(by['PAY-1'].priority, 'P1');
  assert.equal(by['PAY-1'].assignee, 'u2');
  assert.equal(by['PAY-2'].parent, out.docs.cards.find((c) => c.data.ext === 'PAY-1').id);
  assert.equal(by['PAY-2'].priority, 'P0');
  assert.equal(by['PAY-2'].due, '2026-12-20');
  assert.equal(by['PAY-2'].area, 'payments');
  assert.equal(by['PAY-3'].status, 'dropped');
  assert.match(by['PAY-3'].note, /Jira assignee: Someone Else/);
  assert.equal(by['PAY-4'].status, 'waiting');
  assert.equal(by['PAY-4'].parent, '');
  assert.match(by['PAY-4'].note, /Part of 1002/);
  assert.equal(by['PAY-4'].due, '2026-12-22');
  const note = out.docs.moves.find((m) => m.data.kind === 'note');
  assert.equal(note.data.comment, 'Please check "edge" cases');
  assert.deepEqual(out.areas.map((a) => a.n), ['payments', 'frontend', 'backend', 'General']);
});

test('helpers', () => {
  assert.equal(jiraDate('14/Dec/26 3:20 PM'), '2026-12-14');
  assert.equal(jiraDate('2026-12-14 15:20'), '2026-12-14');
  assert.equal(mapStatus('Selected for Development'), 'doing');
  assert.equal(mapStatus('Renewals'), 'todo');
  assert.equal(convert('board.json', JSON.stringify(trello), { members }).source, 'Trello');
  assert.throws(() => convert('x.csv', 'a,b\n1,2'), /not a Jira export/);
  assert.throws(() => convert('x.json', '{"a":1}'), /not a Trello board export/);
});
