# Taskboard

A team task board in the spirit of Jira and Trello, built to be easy to start and easy to keep current.

- **Board, Table, Timeline, Focus, Ideas and Insights** views, with drag and drop, epics and sub-tasks, P0–P3 priorities, start and due dates, repeating tasks, checklists, comments and simple automation rules.
- **Teams:** sign-in, workspaces, invite links, owners on cards, a "My cards" filter, and a record of who changed what.
- **Live updates:** when a teammate changes a card, everyone with the board open sees it straight away.
- **Quick add in plain English:** `chase Legal on the contract fri p1 @sara #ops` creates a P1 card, due Friday, owned by Sara, in Ops.
- **Paste notes:** paste a list (or, with AI on, meeting notes, an email or a photo of handwritten notes) and pick which cards to keep.
- **Weekly update:** a status note drafted from what moved on the board in the last 7 days, ready to copy into an email or chat.
- **Backups:** download any board as a file and restore it later, from the account menu on the board.

## Run it on your computer

You need Node.js 22.13 or newer. There is nothing to install.

```bash
npm start
```

Open http://localhost:3000. The first account you create becomes the owner. Invite teammates from the home page or from the account menu on a board.

To try it with sample AI answers, without an API key:

```bash
npm run dev
```

## Settings

Set these as environment variables, or copy `.env.example` to `.env`. All are optional.

| Setting | What it does | Default |
| --- | --- | --- |
| `PORT` | Port to listen on | `3000` |
| `APP_NAME` | Name shown in the app | `Taskboard` |
| `DB_FILE` | Where the database file lives | `./data/taskboard.db` |
| `SIGNUP` | `invite`: only the first account, then invite links. `open`: anyone can sign up and gets their own workspace | `invite` |
| `ANTHROPIC_API_KEY` | Turns on the AI features. Each use is billed to this key | off |
| `AI_MODEL` | Model for the AI features | `claude-sonnet-5-5` |
| `COOKIE_SECURE` | Set to `1` when serving over HTTPS behind a proxy that doesn't send `x-forwarded-proto` | off |

Without an API key, everything works except AI: paste notes then turns each line into a card, and the Ideas tab hides its suggestions button.

## Host it for your team

The app is one Node process with a SQLite file, so any host that keeps a file on a persistent disk will do. Always serve it over HTTPS.

- **Docker** on any server: `docker build -t taskboard .` then `docker run -d -p 3000:3000 -v taskboard-data:/data taskboard`.
- **Render, Railway or Fly.io:** deploy from this repository with `npm start` as the start command. Attach a persistent disk or volume and set `DB_FILE` to a path on it, for example `/data/taskboard.db`. Without a persistent disk, the data is lost on every deploy.

Run a single instance. Live updates are passed between people inside that one process.

### Backups

Each board can be downloaded from its account menu, under **Download a backup**. To back up everything, copy the database file while the app is stopped, or run `sqlite3 data/taskboard.db ".backup backup.db"` while it runs.

### Admin tasks

```bash
npm run admin -- users                              # list accounts
npm run admin -- reset-password someone@example.com # print a temporary password
```

The app doesn't send email, so password resets go through this command.

## Tests

```bash
npm test             # API tests: sign-up, invites, permissions between workspaces, live updates, import and export
python3 test/e2e.py  # browser walk-through (needs: pip install playwright && playwright install chromium)
```

## How it's built

```
server/index.js   HTTP server, routes, permissions, live updates (server-sent events)
server/db.js      SQLite schema (Node's built-in node:sqlite)
server/auth.js    passwords (scrypt), sessions, rate limiting
server/ai.js      optional Anthropic API calls, with a mock mode for tests
server/admin.js   command-line admin tasks
public/index.html sign-in, sign-up, invites, boards and people
public/app.html   the board itself
public/js/store.js the board's data layer: reads and writes through the API, applies live updates
test/             API tests (node:test) and a browser test (Playwright)
```

Each board stores its data as JSON documents in four collections: `cards`, `moves` (the history behind every change), `ideas` and `meta` (board rules). The server checks workspace membership on every request. Writes must be same-origin JSON, which blocks cross-site form posts.

## Not built yet

- Email: invitations, password resets and reminders are links or admin commands for now.
- Reminders that reach you outside the app.
- File attachments on cards.
- Running more than one server instance.
