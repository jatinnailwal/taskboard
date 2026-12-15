// Things that happened, announced in one place. The bell, webhooks, Slack and any future add-on listen here,
// so a new integration is a listener, not another change to the code that saves cards.
//
// Events (payloads always carry `board`, the board row):
//   card.saved     { board, id, card, before, user }   a card was created or changed (before is null when new)
//   card.deleted   { board, id, user }
//   history.added  { board, id, move, user }           a new history record: a move, comment, edit or new card
//   notification   { board, userId, cardId, kind, actor, text, link }   something reached a person's bell
//
// Listeners run at once, in the order they were added. One that throws, or returns a promise that fails,
// is logged and doesn't stop the others.
import { log } from './log.js';

const listeners = new Map();

export function on(type, fn) {
  if (!listeners.has(type)) listeners.set(type, []);
  listeners.get(type).push(fn);
  return () => { const l = listeners.get(type); const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
}

export function emit(type, payload) {
  for (const fn of [...(listeners.get(type) || []), ...(listeners.get('*') || [])]) {
    const report = (e) => log('error', `listener for ${type} failed`, { error: e && e.message ? e.message : String(e) });
    try {
      const out = fn(payload, type);
      if (out && typeof out.catch === 'function') out.catch(report);
    } catch (e) { report(e); }
  }
}
