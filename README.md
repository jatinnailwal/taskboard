# Taskboard

A team task board in the spirit of Jira and Trello. It's built to be easy to start, easy to keep current, and easy to run on your own servers, in English or Arabic.

**Working on cards**
- Board, Table, Timeline, Focus, Ideas and Insights views, with drag and drop, epics and sub-tasks, P0–P3 priorities, start and due dates with an optional due time, repeating tasks, checklists, comments and simple automation rules. The Timeline has a **Today** view by the hour, for work due the same day.
- Four columns: **To do**, **In progress**, **Waiting** and **Done**. A To do card with no owner and no priority is tagged *To sort*; a Waiting card with nobody to wait on shows *On hold*. Dropped cards sit in Done, crossed out, and Done shows the 8 most recent cards until you ask for more. (Boards from before December 2026 had seven columns; their cards moved into these four by themselves, and their history keeps the old names.)
- A ⋯ menu on every card to mark it done, move it, assign it, or set its due date or priority without opening it. Card details open in a panel at the side, so the board stays in view: properties first, the rarely used ones behind **More details**, then the work and the comments as a conversation.
- On wide screens a list of the workspace's boards sits on the left. Hide it with the button at its top (or press `[`) to give the board the whole width; the button at the start of the header brings it back, and the page remembers your choice. The filter row keeps search, **My cards**, **Overdue** and **Idle** in view, and the rest behind **Filter**.
- Quick add in plain English or Arabic: `chase Legal on the contract fri p1 @sara #ops`, or `مراجعة العقد غدا p2 @me`.
- Paste notes: paste a list (or, with AI on, meeting notes, an email or a photo of handwritten notes) and pick which cards to keep.
- A weekly update drafted from what moved on the board, and a reminder message drafted for any card that is waiting on someone.
- Ask about this board: the speech-bubble button (or `A`) opens a panel where anyone on the board, view-only people too, can ask in their own words, such as "What is overdue?", "What is Sara working on?" or "Why is the contract card on hold?". Answers come from the board's cards, comments and history, and link to the cards they are about. Follow-up questions keep the conversation. The bot only reads; it can't change anything. Without AI set up, it shows the cards that match your words instead. Each question counts toward the workspace's monthly AI allowance.
- Files on cards: add them with a button, by dragging them in, or by pasting a screenshot. Pictures show as previews, and cards show a paperclip count. Adding a file with the same name again makes it the new version; earlier versions stay one click away. A comment can carry its own files (Attach files, next to Send), so the proof sits with what was said about it.
- Keyboard shortcuts: press `?` on a board to see them. `N` adds a card, `/` searches cards and their comments, `A` asks about the board, `1` to `6` switch views.
- Due dates can have a time. A card turns overdue once that time has passed, so same-day hand-offs show up as late. Cards can also be flagged as idle after a number of hours (Board rules), for work that should move within the day.
- The in-progress limit counts each person's cards, so a team isn't warned because of the sum of everyone's work. Board rules can switch it to one number for the whole board.
- Light, dark, or match your device: choose under Appearance in your account menu.

**Teams**
- Sign-in, workspaces, invite links (only wrong passwords count toward the sign-in limit, per account, so a team on one network isn't locked out together), a "Forgot your password?" email link (when email is set up), and three roles: admins, people who can edit, and people who can only view.
- Card owners and a "My cards" filter.
- Search across all your boards from the home page (press `/`). It looks in titles, notes, next actions, checklists and comments, puts title matches first, and highlights the words it found.
- "My cards" on the home page: your open cards from every board, grouped into overdue, due today, in progress, waiting on others and due this week.
- @mentions in comments: type `@` and pick a teammate. The bell (and "For you" on the home page) shows when someone gives you a card, comments on or moves one of your cards, or mentions you. It also tells you when one of your cards passes its due time.
- "Since you were last here": after a few hours away, a board shows a short summary of what your teammates changed.
- Getting started: new workspaces see three first steps and can add an example board whose cards show how everything works.
- Live updates: everyone with the board open sees changes as they happen.
- Who's here: the faces of teammates who have the board open sit in the header, and a card shows who else has it open, so two people don't change it at once.
- Board rules everyone must follow, set by workspace admins and checked by the server for every save: finish the checklist before completing, give started work an owner, and approval before a card is completed. With approvals on, members ask; admins hear about each request in their bell, with how many steps are done and how many files are attached, see **Waiting for approval**, and approve the card or send it back, and the person who asked hears the answer in their bell. Asking needs a finished checklist too, and unticking a step takes the request back.
- Replies: answer a comment on a card and the reply sits under it. The person who wrote the comment, and others who replied, hear about it in their bell.

**Moving from Trello or Jira**
- Import a Trello board (JSON export) or Jira issues (CSV export) when you create a board. Lists, labels, people, dates, checklists, comments and epics come across.

**Outside the app**
- A morning email on work days, sent only when cards need you.
- An email when someone gives you a card.
- Slack direct messages for everything in your bell: a card given to you, comments and moves on your cards, and @mentions.
- Teams and Slack updates for each board, and signed webhooks for your own apps.
- A private address for adding cards from Power Automate, Zapier or forwarded email.
- It can be installed on a phone or desktop like an app.

**For IT and admins**
- Sign in with Microsoft, Google or any OpenID Connect provider, and a switch that makes everyone in a workspace use it.
- Automatic accounts (SCIM) from Okta, Microsoft Entra ID or another identity provider: people are added, renamed and switched off from there.
- Personal API tokens for scripts, with an end date, and read-only if you like.
- An audit log with CSV export.
- A list of your signed-in devices, with sign-out for each one or for all the others.
- Health checks, a status page for monitoring tools, a reference number on every request, and JSON logs.
- A Server health page in the app for the people who run the server.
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

The AI gives sample answers here. To try real answers on this data (the Ask panel, paste notes, the weekly update), put `OPENROUTER_API_KEY` (or `ANTHROPIC_API_KEY`) in `.env` and run `npm run sample -- --real-ai`. With the free model this costs nothing.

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
| `OPENROUTER_API_KEY` | Turns on the AI features through [OpenRouter](https://openrouter.ai), with open-source models (see "AI" below) | off |
| `ANTHROPIC_API_KEY` | Turns on the AI features with Claude, through the Anthropic API instead. Each use is billed to this key | off |
| `AI_PROVIDER` | `openrouter` or `anthropic`, when both keys are set | OpenRouter |
| `AI_MODEL` | Model for the AI features. On OpenRouter, a model name such as `z-ai/glm-5.3:free` | `nvidia/nemotron-3.5-super-vl:free` on OpenRouter, `claude-sonnet-5-5` on Anthropic |
| `OPENROUTER_ALLOW_TRAINING` | `1` lets OpenRouter use hosts that may keep and learn from what they are sent. Free models may need it | off |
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
| `SERVER_ADMINS` | Emails (comma-separated) of the people who run this server. They see **Server health** on the home page | the first account made |
| `LOG_FORMAT` | `json` writes each log line as one JSON object, for log collectors | readable lines |
| `LOG_REQUESTS` | `1` logs every request with its status, time taken and reference | off |
| `TRUST_PROXY` | Set to `1` when the app runs behind a proxy or host that sets `x-forwarded-for`. Then the sign-in limit and activity log use each person's real address. Leave it off when people reach the app directly, or they could fake their address | off |

## Setting things up

**Email.** Create an account with [Resend](https://resend.com) or [Postmark](https://postmarkapp.com), verify your sending domain, and set `EMAIL_PROVIDER`, `EMAIL_FROM` and the key. Each person can change the time of their morning email, or turn it and the alerts off, under their name on the home page. The morning email skips the workspace's weekend, which admins set under **Workspace settings**.

**Teams or Slack.** Open a board's settings from the home page (the ⋯ on the board), then paste a webhook address:
- **Teams:** in the channel, open Workflows and choose "Post to a channel when a webhook request is received".
- **Slack:** add an incoming webhook to the channel.

Choose whether to send every change or only new and finished cards. **Send a test** checks the connection.

**Other webhooks (your own app, Zapier, Power Automate).** Any other address gets JSON: `{"text": "...", "link": "...", "event": "move"}`. Each message is signed in the [Standard Webhooks](https://www.standardwebhooks.com) format, so the receiving app can check that it really came from your board and wasn't changed:
- When you add the address, the board settings show a **signing secret** (`whsec_...`) once. Copy it into the receiving app. **New signing secret** replaces it; the old one stops working at once. Addresses added before signing existed show **Make a signing secret**.
- Each message has the headers `webhook-id`, `webhook-timestamp` (seconds) and `webhook-signature` (`v1,` and a base64 HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>`, keyed with the part of the secret after `whsec_`, base64-decoded).
- The receiver should reject messages whose timestamp is more than 5 minutes off, and ignore a `webhook-id` it has already seen: a message that is sent again after a failure keeps its id.
- The Standard Webhooks libraries (JavaScript, Python, Go, PHP and others) do these checks for you. In plain Node:

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
function fromTaskboard(secret, headers, rawBody) {
  const id = headers['webhook-id'], ts = headers['webhook-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const want = 'v1,' + createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${id}.${ts}.${rawBody}`).digest('base64');
  const got = String(headers['webhook-signature'] || '').split(' ').find((s) => s.length === want.length) || '';
  return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
```

**AI.** The AI features (paste notes, the weekly update, idea suggestions, Ask about this board) are off until you add a key. The simplest is a free open-source model through OpenRouter:
1. Make an account at [openrouter.ai](https://openrouter.ai) and create an API key (Keys). A separate account just for Taskboard keeps it apart from your own.
2. Put `OPENROUTER_API_KEY=...` in `.env` and restart. The default model is `nvidia/nemotron-3.5-super-vl:free`: open source, free, and it reads photos.

Things to know about free models:
- **Limits.** OpenRouter allows free models only a limited number of requests a day. When it runs out, people see "The AI has reached its limit for now". Adding a little credit to the account raises the limit; a paid model (set `AI_MODEL`) removes it.
- **Your data.** Each request sends board text (cards and comments) to the model's host. Taskboard asks OpenRouter for hosts that don't keep it. Hosts of free models often do keep it and may learn from it; if no host of the model promises otherwise, people see a message naming `OPENROUTER_ALLOW_TRAINING`. Set it to `1` only if that's acceptable for what your team writes on its boards. Your OpenRouter account has privacy settings that can also block such hosts.
- **Switching later.** Change `AI_MODEL` to any model on OpenRouter, or set `ANTHROPIC_API_KEY` (and `AI_PROVIDER=anthropic`) to use Claude. Nothing else changes.

**Slack direct messages.** Each person gets a private Slack message for everything that reaches their bell: a card given to them, a comment on or move of one of their cards, and @mentions. Never for things they did themselves. This is separate from the channel webhooks above.
1. Go to [api.slack.com/apps](https://api.slack.com/apps), **Create New App**, **From a manifest**, pick your Slack workspace, and paste [docs/slack-app-manifest.yml](docs/slack-app-manifest.yml). It sets everything below. (Or choose **From scratch** and, under **OAuth & Permissions**, add the bot scopes `chat:write`, `users:read` and `users:read.email`.)
2. The bot can only send messages and look people up by email. It can't read messages or channels.
3. **Install to Workspace** (a Slack admin may need to approve it), then copy the **Bot User OAuth Token** (`xoxb-…`).
4. Set `SLACK_BOT_TOKEN` to it and restart the app. Also set `PUBLIC_URL`, so the "Open the card" button in each message leads to your app.

People are found in Slack by email, so their Slack email must be the one they sign in with here. Each person can turn the messages off, or **Send me a test message**, under their name on the home page. Messages appear in the app's **Messages** tab in Slack.

**Adding cards from other apps.** In the same board settings, **Create an address**. Anything that can send a web request can then add cards, by posting JSON such as `{"title": "Renew the lease p1", "text": "details", "from": "name@company.com", "due": "2026-12-31"}`. Examples:
- a Power Automate flow, such as "when I flag an email in Outlook"
- a Zapier zap
- an inbound email service such as Postmark inbound

Cards land in To do. A card sent from a teammate's email address is given to that teammate.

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

**Make everyone use the work account.** On the Admin page, under **Sign-in**, tick **Everyone must sign in with their work account**. You can only turn this on while you are signed in with your work account yourself, so you can't lock yourself out. People who signed in with a password are asked to sign in again with their work account before they see the workspace. API tokens keep working only if they were made after a work-account sign-in.

### Automatic accounts (SCIM)

Your identity provider can add people to a workspace, keep their names and emails up to date, and switch them off when they leave.

1. On the Admin page, under **Automatic accounts (SCIM)**, click **Turn on SCIM**.
2. Copy the two values it shows. The secret is shown only once.
3. In your identity provider:
   - **Microsoft Entra ID:** open the enterprise application, then **Provisioning**, set the mode to **Automatic**, and paste the address into **Tenant URL** and the secret into **Secret token**.
   - **Okta:** in the app's **Provisioning** settings, paste the address into **SCIM connector base URL**, use `userName` as the unique identifier, and choose **HTTP Header** with the secret as the bearer token.
4. Assign people to the app in the identity provider.

What happens:
- People it adds join with **Can edit**. If they don't have an account yet, one is made without a password: they sign in with their work account, or set a password with **Forgot your password?**
- Switching someone off removes them from the workspace at once and closes their open boards. If they are in no other workspace, they are signed out everywhere and their API tokens stop working.
- The workspace owner can't be switched off this way.
- Groups aren't supported yet. Roles are changed on the Admin page as usual.
- **Make a new secret** replaces the old one, which stops working at once. **Turn off SCIM** stops it completely; people already added stay.

### API tokens

Scripts and other apps can work with your boards as you. Open your name on the home page, then **API tokens**: give the token a name, choose when it stops working, and tick **Can only read** if the script only needs to look. The token is shown once.

```bash
curl -H "Authorization: Bearer tb_..." https://your-server/api/me
```

A token has your role on each workspace. It can't sign in, change your account, make more tokens, or open Server health. Writes need `content-type: application/json`, the same as the app. Remove a token on the same screen and it stops working at once.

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
- **AWS EC2:** a step-by-step guide, with HTTPS, backups to S3 and monitoring, is in [docs/deploy-aws-ec2.md](docs/deploy-aws-ec2.md).
- **Render, Railway or Fly.io:** deploy from this repository with `npm start` as the start command. Attach a persistent disk or volume and set `DB_FILE` to a path on it, for example `/data/taskboard.db`. Without a persistent disk, the data is lost on every deploy.

Run a single instance. Live updates and sign-in hand-offs are kept inside that one process.

**Health checks and monitoring.** Point your load balancer or uptime monitor at `/healthz` (the app answers) or `/readyz` (it can also use its database). For more detail, set `STATUS_TOKEN` and call `GET /api/status` with the header `Authorization: Bearer <STATUS_TOKEN>`. It returns the version, uptime, memory, database size, counts, live connections, backups, and messages waiting to be sent or failed. A growing `queue.waiting` or any `queue.failed` means email, webhooks or Slack aren't getting through.

The same details are on the home page under **Server health**, for the people in `SERVER_ADMINS` (without it, the person who made the first account). It says in plain words what needs attention, lists messages that could not be sent with the reason, and has a button to send them again. Other people don't see the button, and the page answers them with "not found".

**Logs and support.** Every response carries an `x-request-id` header (a proxy's own id is kept). When something goes wrong on the server, the person sees a reference such as `3f9a1c2b7d10`, and the same reference is in the log line, so support can find exactly what happened. Set `LOG_FORMAT=json` for log collectors.

**Security headers.** Pages are sent with a content security policy: they can only talk to this server, can't be shown inside other sites, and load nothing but Google Fonts from elsewhere. Over HTTPS the app also asks browsers to always use HTTPS (HSTS). Attached files live next to the database (`data/files`), so keep that folder on the persistent disk too.

### Backups

- **Automatic:** a full copy of the database is saved every 24 hours to `data/backups`, and the latest 14 are kept. Attached files are copied to `data/backups/files` at the same time, and files that no kept backup needs any more are removed from there. Copy that folder somewhere else as well, such as a different disk or cloud storage.
- **On demand:** run `npm run admin -- backup`.
- **Per board:** download a board from its account menu, under **Download a backup**.

To restore, stop the app, replace the database file with a backup, copy `backups/files` back into `data/files`, and start it again. A per-board backup file doesn't include attached files. When you restore one and choose to replace the board, the files of the cards it replaced are removed too.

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
                     # events, retries, health and status, security headers, search, signed-in devices,
                     # API tokens, SCIM, requiring the work account
python3 test/e2e.py  # browser walk-through in English and Arabic (needs: pip install playwright && playwright install chromium)
```

## How it's built

```
server/index.js     HTTP server, routes, permissions, live updates, audit log, backups, morning email
server/db.js        SQLite schema and upgrades (Node's built-in node:sqlite)
server/auth.js      passwords (scrypt), sessions, rate limiting
server/sso.js       sign-in with a work account (OpenID Connect)
server/scim.js      automatic accounts from an identity provider (SCIM 2.0)
server/notify.js    email and Teams / Slack / webhook messages
server/example.js   the cards on the example board
server/slack.js     Slack direct messages
server/events.js    one place where changes are announced; alerts, webhooks and Slack listen there
server/queue.js     sending email, webhooks and Slack messages, with retries
server/log.js       log lines (readable or JSON)
server/files.js     storing card attachments on disk
server/ai.js        optional AI calls (OpenRouter or Anthropic), with a mock mode for tests
server/prompts.js   the AI instructions for quick add from a photo or list, the weekly update and idea help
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
