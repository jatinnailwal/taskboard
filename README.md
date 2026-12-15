# Taskboard

A team task board in the spirit of Jira and Trello. It's built to be easy to start, easy to keep current, and easy to run on your own servers, in English or Arabic.

**Working on cards**
- Board, Table, Timeline, Focus, Ideas and Insights views, with drag and drop, epics and sub-tasks, P0–P3 priorities, start and due dates, repeating tasks, checklists, comments and simple automation rules.
- A ⋯ menu on every card to mark it done, move it, assign it, or set its due date or priority without opening it. Card details show the work on the left, properties on the right, and comments as a conversation.
- Quick add in plain English or Arabic: `chase Legal on the contract fri p1 @sara #ops`, or `مراجعة العقد غدا p2 @me`.
- Paste notes: paste a list (or, with AI on, meeting notes, an email or a photo of handwritten notes) and pick which cards to keep.
- A weekly update drafted from what moved on the board, and a reminder message drafted for any card that is waiting on someone.
- Ask about this board: the speech-bubble button (or `A`) opens a panel where anyone on the board, view-only people too, can ask in their own words, such as "What is overdue?", "What is Sara working on?" or "Why is the contract card on hold?". Answers come from the board's cards, comments and history, and link to the cards they are about. Follow-up questions keep the conversation. The bot only reads; it can't change anything. Without AI set up, it shows the cards that match your words instead. Each question counts toward the workspace's monthly AI allowance.
- Files on cards: add them with a button, by dragging them in, or by pasting a screenshot. Pictures show as previews, and cards show a paperclip count.
- Keyboard shortcuts: press `?` on a board to see them. `N` adds a card, `/` searches, `A` asks about the board, `1` to `6` switch views.
- Light, dark, or match your device: choose under Appearance in your account menu.

**Teams**
- Sign-in, workspaces, invite links, a "Forgot your password?" email link (when email is set up), and three roles: admins, people who can edit, and people who can only view.
- Card owners and a "My cards" filter.
- Search across all your boards from the home page (press `/`). It looks in titles, notes, next actions, checklists and comments, puts title matches first, and highlights the words it found.
- "My cards" on the home page: your open cards from every board, grouped into overdue, due today, in progress, waiting on others and due this week.
- @mentions in comments: type `@` and pick a teammate. The bell (and "For you" on the home page) shows when someone gives you a card, comments on or moves one of your cards, or mentions you.
- "Since you were last here": after a few hours away, a board shows a short summary of what your teammates changed.
- Getting started: new workspaces see three first steps and can add an example board whose cards show how everything works.
- Live updates: everyone with the board open sees changes as they happen.

**Moving from Trello or Jira**
- Import a Trello board (JSON export) or Jira issues (CSV export) when you create a board. Lists, labels, people, dates, checklists, comments and epics come across.

**Outside the app**
- A morning email on work days, sent only when cards need you.
- An email when someone gives you a card.
- Slack direct messages for everything in your bell: a card given to you, comments and moves on your cards, and @mentions.
- Teams and Slack updates for each board.
- A private address for adding cards from Power Automate, Zapier or forwarded email.
- It can be installed on a phone or desktop like an app.

**For IT and admins**
- Sign in with Microsoft, Google or any OpenID Connect provider.
- An audit log with CSV export.
- A list of your signed-in devices, with sign-out for each one or for all the others.
- Health checks, a status page for monitoring tools, a reference number on every request, and JSON logs.
- Email, webhook and Slack messages that fail are tried again for about 15 minutes, and survive a restart.
- An admin page showing usage and invite links.
- A monthly AI allowance per workspace.
- Automatic database backups.
- One process and one database file, so it runs on your own servers or in-country hosting.

**Language**
- An Arabic interface with a right-to-left layout, chosen per person. Card text keeps whatever language it was typed in.

## Run it on your computer

You need Node.js 22.13 or newer. There is nothing to install.

```bash
npm start
```

Open http://localhost:3000. The first account you create becomes the owner. Invite teammates from the home page.

To try it with sample AI answers, open sign-up, and emails printed in the terminal instead of sent (works on Windows, Mac and Linux):

```bash
npm run dev
```

## Try it with sample data

```bash
npm run sample
```

This starts the app on http://localhost:3000 with a separate sample database in `data/sample`, filled fresh each time. Your own data is not touched. It has a workspace with four people (the password for each is `sample-password`):

| Email | Role |
| --- | --- |
| `sam@example.com` | Owner |
| `sara@example.com` | Admin |
| `omar@example.com` | Can edit |
| `priya@example.com` | Can only view |

There are two boards with cards in every column: an epic with sub-tasks, overdue, repeating and idle cards, comments and history, attached files, ideas with a sketch, and a card that came in by email. Sign in as two people in different browsers to watch changes arrive live.

`python test/sample_check.py` loads the same data into a temporary copy and checks it in a browser. It checks that every card shows in the right column, that cards move by dragging and from the card itself, that moves are saved and reach teammates live, and that view-only people can't move anything.

## A preview without a server

`python3 tools/build_demo.py` writes `dist/preview.html`: one page with the board and sample cards, which opens in any browser with no server. Changes stay in that browser. Sign-in, email, AI, files and downloads only work in the full app.

## Settings

Set these as environment variables, or copy `.env.example` to `.env`. All are optional.

| Setting | What it does | Default |
| --- | --- | --- |
| `PORT` | Port to listen on | `3000` |
| `PUBLIC_URL` | The address people use, for links in emails, Teams messages and work-account sign-in | `http://localhost:PORT` |
| `APP_NAME` | Name shown in the app | `Taskboard` |
| `DB_FILE` | Where the database file lives | `./data/taskboard.db` |
| `SIGNUP` | `invite`: only the first account, then invite links. `open`: anyone can sign up and gets their own workspace | `invite` |
| `ANTHROPIC_API_KEY` | Turns on the AI features. Each use is billed to this key | off |
| `AI_MODEL` | Model for the AI features | `claude-sonnet-5-5` |
| `ASK_MAX_CHARS` | Most board text sent with one question. Bigger boards send open cards, the cards the question is about and the newest history first | `200000` |
| `AI_MONTHLY_LIMIT` | Default monthly AI requests per workspace. Admins can set their own | no limit |
| `EMAIL_PROVIDER` | `resend`, `postmark`, or `log` (print instead of sending) | off |
| `EMAIL_FROM` | Sender, e.g. `Taskboard <tasks@yourcompany.com>` | |
| `RESEND_API_KEY` / `POSTMARK_TOKEN` | Key for the email service you chose | |
| `SLACK_BOT_TOKEN` | Turns on Slack direct messages (see below). The bot token of your Slack app, starting `xoxb-` | off |
| `DEFAULT_TZ` | Time zone for people who haven't opened the app yet | `UTC` |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Turn on sign-in with a work account (see below) | off |
| `OIDC_LABEL` | Name on the sign-in button, e.g. `Microsoft` | `your work account` |
| `OIDC_DOMAINS` | Email domains allowed to sign in, comma separated | any |
| `OIDC_WORKSPACE` | Workspace id that new work-account users join automatically | none |
| `MAX_FILE_MB` | Largest file that can be attached to a card | `25` |
| `STORAGE_LIMIT_MB` | File storage per workspace; `0` means no limit | `0` |
| `FILES_DIR` | Where attached files are kept | `data/files` |
| `BACKUP_EVERY_HOURS` | How often to back up the database; `0` turns it off | `24` |
| `BACKUP_KEEP` | How many backups to keep | `14` |
| `BACKUP_DIR` | Where backups go | `data/backups` |
| `COOKIE_SECURE` | Set to `1` when serving over HTTPS behind a proxy that doesn't send `x-forwarded-proto` | off |
| `STATUS_TOKEN` | A secret of 16 or more characters. Turns on `GET /api/status` for monitoring tools (see below) | off |
| `LOG_FORMAT` | `json` writes each log line as one JSON object, for log collectors | readable lines |
| `LOG_REQUESTS` | `1` logs every request with its status, time taken and reference | off |
| `TRUST_PROXY` | Set to `1` when the app runs behind a proxy or host that sets `x-forwarded-for`. Then the sign-in limit and activity log use each person's real address. Leave it off when people reach the app directly, or they could fake their address | off |

## Setting things up

**Email.** Create an account with [Resend](https://resend.com) or [Postmark](https://postmarkapp.com), verify your sending domain, and set `EMAIL_PROVIDER`, `EMAIL_FROM` and the key. Each person can change the time of their morning email, or turn it and the alerts off, under their name on the home page. The morning email skips the workspace's weekend, which admins set under **Workspace settings**.

**Teams or Slack.** Open a board's settings from the home page (the ⋯ on the board), then paste a webhook address:
- **Teams:** in the channel, open Workflows and choose "Post to a channel when a webhook request is received".
- **Slack:** add an incoming webhook to the channel.

Choose whether to send every change or only new and finished cards. **Send a test** checks the connection.

**Slack direct messages.** Each person gets a private Slack message for everything that reaches their bell: a card given to them, a comment on or move of one of their cards, and @mentions. Never for things they did themselves. This is separate from the channel webhooks above.
1. Go to [api.slack.com/apps](https://api.slack.com/apps), **Create New App**, **From scratch**, and pick your Slack workspace.
2. Under **OAuth & Permissions**, add the bot scopes `chat:write`, `users:read` and `users:read.email`.
3. **Install to Workspace** (a Slack admin may need to approve it), then copy the **Bot User OAuth Token** (`xoxb-…`).
4. Set `SLACK_BOT_TOKEN` to it and restart the app. Also set `PUBLIC_URL`, so the "Open the card" button in each message leads to your app.

People are found in Slack by email, so their Slack email must be the one they sign in with here. Each person can turn the messages off, or **Send me a test message**, under their name on the home page. Messages appear in the app's **Messages** tab in Slack.

**Adding cards from other apps.** In the same board settings, **Create an address**. Anything that can send a web request can then add cards, by posting JSON such as `{"title": "Renew the lease p1", "text": "details", "from": "name@company.com", "due": "2026-12-31"}`. Examples:
- a Power Automate flow, such as "when I flag an email in Outlook"
- a Zapier zap
- an inbound email service such as Postmark inbound

Cards land in To sort. A card sent from a teammate's email address is given to that teammate.

**Sign in with Microsoft (Entra ID).**
1. In the Entra admin center, go to **App registrations → New registration**.
2. Add a **Web** redirect address: `https://your-address/api/auth/sso/callback`.
3. Under **Certificates & secrets**, create a client secret.
4. Set these values:
   - `OIDC_ISSUER=https://login.microsoftonline.com/<your tenant id>/v2.0`
   - `OIDC_CLIENT_ID` = the application (client) ID
   - `OIDC_CLIENT_SECRET` = the secret
   - `OIDC_LABEL=Microsoft`
   - `OIDC_DOMAINS` = your company's email domain
5. Set `PUBLIC_URL` to the same address you used in step 2.

**Sign in with Google.**
1. In Google Cloud, go to **APIs & Services → Credentials** and create an OAuth client of type Web application, with the same redirect address.
2. Set `OIDC_ISSUER=https://accounts.google.com`, the client ID and secret, and `OIDC_LABEL=Google`.

**Who can join with a work account.** New work-account users need an invite link, unless:
- `OIDC_WORKSPACE` is set, which adds them to that workspace automatically, or
- `SIGNUP=open` is set.

People who already have a password account with the same email are linked to their work account when the email can be trusted: either the provider says it checked the address, or `OIDC_DOMAINS` is set and the issuer is your own organization's. Otherwise they are asked to sign in with their password.

**Arabic.** Each person chooses their language under their name on the home page, or in the account menu on a board.

## Roles

| Role | Can do |
| --- | --- |
| Owner | Everything, and can't be removed |
| Admin | Everything in the workspace: invites, roles, board connections, the admin page and audit log, deleting boards |
| Can edit | Create boards and cards, change anything on boards |
| Can only view | See boards, open and download files, download a backup, nothing else |

## Host it for your team

The app is one Node process with a SQLite file. Any host that keeps a file on a persistent disk will do, including servers inside your company or a cloud region in your country. Always serve it over HTTPS.

- **Docker** on any server:
  ```bash
  docker build -t taskboard .
  docker run -d -p 3000:3000 -v taskboard-data:/data taskboard
  ```
- **Render, Railway or Fly.io:** deploy from this repository with `npm start` as the start command. Attach a persistent disk or volume and set `DB_FILE` to a path on it, for example `/data/taskboard.db`. Without a persistent disk, the data is lost on every deploy.

Run a single instance. Live updates and sign-in hand-offs are kept inside that one process.

**Health checks and monitoring.** Point your load balancer or uptime monitor at `/healthz` (the app answers) or `/readyz` (it can also use its database). For more detail, set `STATUS_TOKEN` and call `GET /api/status` with the header `Authorization: Bearer <STATUS_TOKEN>`. It returns the version, uptime, memory, database size, counts, live connections, backups, and messages waiting to be sent or failed. A growing `queue.waiting` or any `queue.failed` means email, webhooks or Slack aren't getting through.

**Logs and support.** Every response carries an `x-request-id` header (a proxy's own id is kept). When something goes wrong on the server, the person sees a reference such as `3f9a1c2b7d10`, and the same reference is in the log line, so support can find exactly what happened. Set `LOG_FORMAT=json` for log collectors.

**Security headers.** Pages are sent with a content security policy: they can only talk to this server, can't be shown inside other sites, and load nothing but Google Fonts from elsewhere. Over HTTPS the app also asks browsers to always use HTTPS (HSTS). Attached files live next to the database (`data/files`), so keep that folder on the persistent disk too.

### Backups

- **Automatic:** a full copy of the database is saved every 24 hours to `data/backups`, and the latest 14 are kept. Attached files are copied to `data/backups/files` at the same time. Copy that folder somewhere else as well, such as a different disk or cloud storage.
- **On demand:** run `npm run admin -- backup`.
- **Per board:** download a board from its account menu, under **Download a backup**.

To restore, stop the app, replace the database file with a backup, copy `backups/files` back into `data/files`, and start it again. A per-board backup file doesn't include attached files.

### Admin tasks

```bash
npm run admin -- users                              # list accounts
npm run admin -- reset-password someone@example.com # print a temporary password
npm run admin -- backup                             # back up the database now
npm run admin -- status                             # accounts, database size, messages waiting or failed (and why)
npm run admin -- retry                              # send the failed messages again
```

When email is set up, people can also reset their own password from the sign-in page. The link works once, for one hour, and signs them out on their other devices. In log mode (`EMAIL_PROVIDER=log`, used by `npm run dev`) the link is printed in the server output.

## Tests

```bash
npm test             # API tests: sign-up, roles, permissions between workspaces, live updates, import,
                     # email, webhooks, card intake, morning email, AI allowance, audit log, backups, work-account sign-in, attachments,
                     # forgotten passwords, the bell and @mentions, "My cards", the example board, Slack messages,
                     # events, retries, health and status, security headers, search, signed-in devices
python3 test/e2e.py  # browser walk-through in English and Arabic (needs: pip install playwright && playwright install chromium)
```

## How it's built

```
server/index.js     HTTP server, routes, permissions, live updates, audit log, backups, morning email
server/db.js        SQLite schema and upgrades (Node's built-in node:sqlite)
server/auth.js      passwords (scrypt), sessions, rate limiting
server/sso.js       sign-in with a work account (OpenID Connect)
server/notify.js    email and Teams / Slack / webhook messages
server/example.js   the cards on the example board
server/slack.js     Slack direct messages
server/events.js    one place where changes are announced; alerts, webhooks and Slack listen there
server/queue.js     sending email, webhooks and Slack messages, with retries
server/log.js       log lines (readable or JSON)
server/files.js     storing card attachments on disk
server/ai.js        optional Anthropic API calls, with a mock mode for tests
server/ask.js       the board text that "Ask about this board" answers from
server/admin.js     command-line admin tasks
public/index.html   sign-in, boards, people, admin page
public/app.html     the board itself
public/js/store.js  the board's data layer: reads and writes through the API, applies live updates
public/js/i18n.js   Arabic translation and right-to-left layout
public/js/importers.js  Trello and Jira import
public/sw.js        offline fallback and installing as an app
test/               API tests (node:test) and a browser test (Playwright)
```

Each board stores its data as JSON documents in four collections:
- `cards`
- `moves`: the history behind every change
- `ideas`
- `meta`: board rules

The server checks workspace membership and role on every request. Writes must be same-origin JSON, which blocks cross-site form posts.

## Not built yet

- Billing and plans.
- Sending email through your own mail server (SMTP). Email goes through Resend or Postmark for now.
- Running more than one server instance.
