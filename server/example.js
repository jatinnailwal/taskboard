// The example board: cards that teach the board by being used. Each card is one small lesson
// ("Drag me to In progress", "Cards turn red when they're overdue"), so a new person learns by trying.
// Dates are relative to today, so the overdue and due-soon cards stay that way.

const pad = (n) => String(n).padStart(2, '0');
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const at = (n) => new Date(Date.now() + n * 864e5).toISOString();

export function exampleDocs(userId) {
  const blank = { area: 'planning', assignee: '', status: 'todo', priority: '', due: '', start: '', remind: '', repeat: '', type: 'task', parent: '', next: '', waiting: '', checklist: [], note: '', asOf: '', source: 'example', idea: '', files: [] };
  const cards = [], moves = [];
  const add = (id, k) => {
    const made = at(-(cards.length + 1) / 24);
    cards.push({ id, data: { ...blank, ...k, order: cards.length * 1000, createdAt: made, updatedAt: made } });
    moves.push({ id: `m-${id}`, data: { card: id, title: k.title, from: '', to: k.status || 'todo', pTo: k.priority || '', comment: '', at: made, kind: 'created' } });
  };
  add('welcome', {
    title: 'Welcome! Open this card to see how a card works', status: 'todo', assignee: userId,
    next: 'Tick the first step in the checklist below',
    note: 'Each card is one piece of work. Inside it you have the next action, a description, a checklist, files and a conversation with your team. Press Esc to close it.',
    checklist: [{ t: 'Open a card', d: true }, { t: 'Tick a step', d: false }, { t: 'Write a comment at the bottom', d: false }],
  });
  moves.push({ id: 'm-welcome-note', data: { card: 'welcome', title: 'Welcome! Open this card to see how a card works', from: 'todo', to: 'todo', comment: 'This is a comment. Everyone on the board sees the conversation, and you can tag a teammate with @ and their name.', at: at(-0.01), kind: 'note' } });
  add('drag', { title: 'Drag me to In progress', status: 'todo', area: 'delivery', assignee: userId, priority: 'P2', due: day(2), next: 'Grab this card and drop it on the In progress column' });
  add('quick', { title: 'Add your own card in the box at the top', status: 'todo', area: 'planning', assignee: userId, note: 'Type a card the way you would say it, for example: Send the report fri p1 @me\n"fri" sets the due date, "p1" the priority and "@me" makes you the owner. Press Enter to add it.' });
  add('late', { title: 'Cards turn red when they are overdue', status: 'doing', area: 'ops', assignee: userId, priority: 'P1', due: day(-1), next: 'Change the due date, or move it to Done' });
  add('wait', { title: 'Waiting on someone? Put the card in Waiting', status: 'waiting', area: 'ops', waiting: 'Finance', note: 'Fill in "Waiting on" so everyone knows who to chase. Open this card and try "Draft a reminder to them".' });
  add('epic', { title: 'An epic groups related cards', status: 'doing', type: 'epic', area: 'planning', assignee: userId, note: 'Its progress bar fills as its sub-tasks are completed.' });
  add('sub1', { title: 'Sub-task: plan the work', status: 'todo', area: 'planning', parent: 'epic' });
  add('sub2', { title: 'Sub-task: this one is already done', status: 'done', area: 'planning', parent: 'epic' });
  add('repeat', { title: 'This card repeats every week', status: 'todo', area: 'admin', assignee: userId, due: day(5), repeat: 'weekly', note: 'Complete it and the next one appears by itself, with the next due date.' });
  add('mention', { title: 'Tag teammates in comments with @', status: 'todo', area: 'people', note: 'Write @ and a name in a comment to tell a teammate. They see it under the bell at the top of the board.' });
  add('hold', { title: 'Paused work also goes to Waiting, with nobody to wait on', status: 'waiting', area: 'people', note: 'A card in Waiting with an empty "Waiting on" shows as on hold.' });
  add('done', { title: 'Finished cards go to Done', status: 'done', area: 'delivery', assignee: userId });
  add('delete', { title: 'Delete this example board when you are ready', status: 'todo', area: 'admin', note: 'On the home page, choose the ⋯ on this board, then Delete board. Your other boards are not affected.' });
  const ideas = [{ id: 'idea', data: { title: 'Ideas live here', text: 'Sketch or write an idea on the Ideas tab, then turn it into cards when it is ready.', strokes: [], w: 1200, h: 700, status: 'new', taskIds: [], createdAt: at(-0.02), updatedAt: at(-0.02) } }];
  return { cards, moves, ideas };
}
