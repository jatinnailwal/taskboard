// The AI prompts the board can ask for. The page sends only the task name and the person's own text;
// the instructions are written here, so /api/ai can't be used as a general-purpose AI by anyone with an account.
// Each prompt starts with a TASK: line so mock mode (server/ai.js) can answer it in tests.

const clip = (v, n) => String(v == null ? '' : v).slice(0, n);
const ymd = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? String(s) : new Date().toISOString().slice(0, 10));

export const AI_TASKS = {
  // Notes, an email or a photo of handwritten notes, turned into cards to pick from.
  braindump(input, ctx) {
    const today = ymd(input.today);
    const day = new Date(today + 'T12:00:00Z').toLocaleDateString('en', { weekday: 'long', timeZone: 'UTC' });
    return `TASK: braindump
Turn the notes below${input.photo ? ' and the attached photo of notes' : ''} into cards for a team task board. Include only real actions someone still has to do. Skip context, greetings and anything already done.
Today is ${today}, a ${day}.
Areas, use the key: ${ctx.areas.map((a) => a.k + ' = ' + a.n).join(', ')}.
People on the team: ${ctx.members.join(', ') || '(just one person)'}.
Priorities: P0 critical, P1 high, P2 medium, P3 low, or "" when the notes don't say.
Reply as {"cards":[{"title":"short action title, under 80 characters","area":"area key or empty","priority":"","due":"YYYY-MM-DD or empty","owner":"a team member's name or empty","waiting":"who or what it waits on, or empty","next":"the first step, or empty"}]}, at most 20 cards.
Never invent deadlines, owners, names or numbers the notes don't state.
TEXT START
${clip(input.text, 20000)}
TEXT END`;
  },

  // The weekly update the board drafted, rewritten for a manager.
  weekly(input) {
    return `TASK: weekly
Rewrite this weekly status update so it reads well for a manager: short headline summary first, then the sections. Keep every fact, name and date exactly as given. Add nothing that isn't in it.
Reply as {"text":"the update as plain text"}
UPDATE START
${clip(input.text, 15000)}
UPDATE END`;
  },

  // An idea from the Ideas tab (and its sketch, if any) turned into tasks.
  idea(input, ctx) {
    const open = ctx.openCards.map((c) => '- ' + (c.epic ? '[epic] ' : '') + c.title).slice(0, 80).join('\n') || '(none)';
    return `TASK: idea
You help a team turn a raw idea into concrete tasks for their shared task board.
Board areas, use the key: ${ctx.areas.map((a) => a.k + ' = ' + a.n).join(', ')}.
Priorities: P0 critical, P1 high, P2 medium, P3 low, or "" if unclear.
Their open cards right now (do not duplicate these):
${open}

The idea:
Title: ${clip(input.title, 200) || '(none)'}
Notes: ${clip(input.text, 5000) || '(none)'}
${input.photo ? 'A hand-drawn sketch of the idea is attached. Read any words, arrows and diagrams in it.' : ''}

Reply with only a JSON array of 1 to 6 tasks, each like:
{"title":"short action title under 70 characters","area":"one area key","priority":"P0, P1, P2, P3 or empty","next":"the very first physical step, under 100 characters","why":"one short sentence on how this follows from the idea"}
Only include tasks the idea actually supports. Do not invent facts, names, numbers or deadlines. If the idea is too vague, return one task to clarify it.`;
  },
};
