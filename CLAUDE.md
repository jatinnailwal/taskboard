# Notes for Claude Code

Taskboard: a team task board. Plain Node (22.13+) with no dependencies, SQLite via `node:sqlite`, static front end in `public/`.

## Commands
- `npm start`: run on http://localhost:3000 (reads `.env` if present)
- `npm run dev`: run with auto-restart, reading `.env` then `dev.env` (open sign-up, mock AI, emails printed), so the dev settings win; works on Windows too
- `npm test`: API tests in `test/*.test.js` (in-memory database, mock AI, email in log mode)
- `python3 test/e2e.py --shots /tmp/shots`: browser test with screenshots (Playwright)
- `npm run sample`: run with fresh sample data (`tools/sample.js`, own database in `data/sample`; password `sample-password`)
- `python3 test/sample_check.py --shots /tmp/shots`: browser check that the sample data shows and moves correctly. Update it when you change the sample cards.

Run both test suites after any change. The browser test fails on any console error.

## Layout
- `server/index.js` holds all routes. Every board route goes through `boardFor()`, which checks workspace membership. Keep it that way for any new route.
- `public/app.html` is the board: one file with its CSS and a large script that starts in `window.__startBoard`. It talks to data only through `public/js/store.js`, which provides a small Firestore-style API (`db.collection(name).doc(id).set/update/delete/onSnapshot`).
- Collections per board: `cards`, `moves`, `ideas`, `meta`. To add a collection, add it to `COLS` in both `server/index.js` and `public/js/store.js`.
- Board areas (the colour tags) are per board, in `boards.areas`, and reach the page as `window.__BOARD.areas`.
- The team features (owners, quick add parser, paste notes, weekly update, account menu) are in the block headed `team, quick add, paste a list, weekly update` in `app.html`.
- Roles: owner > admin > member ("Can edit") > viewer ("Can only view"). Reads use `boardFor(id, user)`; writes use `boardFor(id, user, 'member')`; admin-only routes add `needRole(ws, user, 'admin')`.
- Record admin-relevant actions with `audit(req, workspaceId, user, 'Past-tense action', target)`. Use `'*'` as the workspace to log to all of the user's workspaces.
- `server/notify.js` sends email and webhook messages. `afterSave()` in `server/index.js` only announces changes with `emit()` from `server/events.js` (`card.saved`, `card.deleted`, `history.added`, `notification`); alerts, the bell, webhooks and Slack are `on(...)` listeners. Add new reactions to changes as listeners, not inside `afterSave()`.
- Anything sent to another service goes through `queue.add(kind, payload)` (`server/queue.js`, table `jobs`): saved, sent at once, retried with backoff, then marked failed. Handlers are registered with `queue.handle()` in `server/index.js`; set `err.permanent` when retrying can't help. Test buttons (webhook, Slack) send directly so people see the error.
- Search: the `search` FTS5 table in `server/db.js` is kept up to date by triggers on `docs` (cards and comments), so any write path is covered. Its rowid is the doc's rowid. `/api/search` checks membership itself and drops comments of deleted cards. Use `ftsQuery()` for anything typed by a person.
- Logs: use `log(level, msg, fields)` from `server/log.js`, not `console`. Each request has `rid` (header `x-request-id`), included in server error messages.
- The bell ("For you"): `notify()` in `server/index.js` stores a row in `notifications` and tells the person's open boards (`op:'notify'`, which `store.js` turns into a `tb:notify` event). `notifyMove()` decides who hears about a history record: people @mentioned (`mentionsIn()`: unique first name or the part of the email before the @) and the card's owner. Never the person who did it. Other destinations push a function onto `notifyHooks`: `server/slack.js` sends each one as a Slack direct message when `SLACK_BOT_TOKEN` is set (people found by email with `users.lookupByEmail`; `users.slack` turns it off per person). Tests use a fake Slack via `SLACK_API_URL`.
- Home page: `/api/my-work` (open cards given to you on every board) and `/api/notifications` feed "My cards" and "For you". `meData()` adds `start` (first steps) to each workspace; cards with `source:'example'` don't count. The example board's cards are in `server/example.js` (template `example` on board create).
- Forgotten passwords: `/api/auth/forgot` and `/api/auth/reset`, tokens stored hashed in `password_resets`, one hour, single use; a reset or a password change signs out the person's other sessions. `/reset/<token>` serves `index.html`.
- Board links can open a card: `/b/<id>?card=<cardId>` (handled in `afterLoad()` in `app.html`).
- `server/sso.js` is the OpenID Connect sign-in. Tests in `test/admin.test.js` run a fake provider.
- Card attachments: `server/files.js` stores each file once under `data/files`, named by its SHA-256; the `files` table links it to a card, and the card document keeps a `files` list that the server updates (never the browser). Only pictures and PDFs open in the browser; everything else downloads, with a sandboxing header. Uploads are raw bodies guarded by the `x-requested-with: taskboard` header (route option `upload: true`).
- `public/js/importers.js` converts Trello and Jira exports; pure functions tested in `test/importers.test.js`.
- `public/js/i18n.js` holds the Arabic dictionary (`AR`) and patterns for text with numbers. New UI text needs an entry there. Mark user content (titles, notes, comments, names) with `translate="no"` and `dir="auto"` so it isn't translated and shows in its own direction.

## Conventions
- No build step and no frameworks. Keep pages working without npm installs.
- Class names in `app.html` share one global stylesheet; search before adding one (`.qa`, `.big` and `.av` clashed before).
- The newer styles sit in the `<style>` block just before `<header>`, which comes before the board's older styles. A newer rule with the same specificity loses, so prefix overrides with an id (`#dw`, `#tools`).
- Layout: one header bar (`.hbar`: board switcher `#bsw`, tabs, `#qopen`, More menu `#morep`, `#me`); quick add `#qa` sits on the filter row `#tools`; card details are `.dmain` plus the `.dside` properties column; each card's ⋯ button (`[data-qcard]`) opens the quick-actions popover.
- User-facing text is plain, sentence case, no jargon.
- AI prompts start with a `TASK:` line so `server/ai.js` mock mode can answer them in tests. The exception is `askBoard()`, whose mock (`mockAsk()` in `server/ask.js`) reads the card lines of the board text.
- Ask about this board: `POST /api/boards/:id/ask` (read access) builds the board text with `boardContext()` in `server/ask.js` and calls `askBoard()` in `server/ai.js`. The rules and board text go in the system prompt, the board text marked for prompt caching: keep `boardContext()` output the same for the same board (sorted, no per-person or per-question text unless the board is too big), or follow-ups stop hitting the cache. Board text is data, never instructions; the bot has no tools and the page shows answers as escaped text. Card ids in answers are checked against the board. AI allowance checks go through `aiAllowance()`. Tests point `ANTHROPIC_API_URL` at a fake API.
