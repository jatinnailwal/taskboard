# Hosting Taskboard on AWS EC2

This guide puts Taskboard on one EC2 server: Docker runs the app, Caddy in front of it handles HTTPS (it gets and renews the certificate by itself), and the data sits in one folder that is backed up daily.

```
people ──HTTPS──▶ Caddy (ports 80, 443) ──▶ Taskboard in Docker (port 3000, only reachable from the server) ──▶ /srv/taskboard/data
```

Plan about two hours the first time. Do the steps in order.

## Before you start

- [ ] **A domain or sub-domain** for the app, such as `tasks.yourcompany.com`, and access to its DNS settings.
- [ ] **An email account with Resend or Postmark**, with your domain verified there (they give you DNS records to add). Without it, password resets and email alerts don't work. Amazon SES isn't supported yet.
- [ ] **Optional:** an OpenRouter API key for the AI features (a free open-source model by default; see "AI" in the README), and the Slack bot token (Slack messages).

## 1. Create the server

In the AWS console, open **EC2 → Launch instance**:

- [ ] **Region:** the one closest to your users. If they're in the UAE, use **Middle East (UAE) me-central-1**.
- [ ] **Image:** Ubuntu Server 24.04 LTS.
- [ ] **Instance type:** `t3.small` (2 GB memory) is plenty for a team. `t3.micro` works for a small trial.
- [ ] **Key pair:** create one and keep the `.pem` file safe. You need it to log in.
- [ ] **Storage:** 20 GB, type gp3. Raise it if people will attach many files.
- [ ] **Security group** (the server's firewall):
  - SSH, port 22: **My IP only**, never "Anywhere"
  - HTTP, port 80: Anywhere (Caddy needs it to get the certificate, then sends everyone to HTTPS)
  - HTTPS, port 443: Anywhere
  - Do **not** open port 3000.

Then:

- [ ] **Elastic IP:** EC2 → Elastic IPs → Allocate, then Associate it with the server. Without it, the address changes when the server restarts.
- [ ] **DNS:** add an **A record** for `tasks.yourcompany.com` pointing to the Elastic IP.

## 2. Install Docker and Caddy

Log in from your computer:

```bash
ssh -i path/to/your-key.pem ubuntu@<elastic-ip>
```

On the server:

```bash
sudo apt update && sudo apt upgrade -y
sudo apt install -y docker.io git caddy unattended-upgrades
sudo systemctl enable --now docker
sudo usermod -aG docker ubuntu      # log out and back in after this
```

`unattended-upgrades` installs security updates for Ubuntu by itself.

## 3. Get the app and build it

```bash
sudo mkdir -p /srv/taskboard/data && sudo chown -R 1000:1000 /srv/taskboard/data
cd /srv/taskboard
sudo git clone https://github.com/jatinnailwal/taskboard.git app
cd app && sudo docker build -t taskboard .
```

If the repository is private, GitHub asks for a username and a token. Create a token with read-only access to this repository (GitHub → Settings → Developer settings → Fine-grained tokens).

The `chown 1000:1000` matters: the app runs as a normal user inside Docker and must be able to write to the data folder.

## 4. Settings

Create `/srv/taskboard/.env` (`sudo nano /srv/taskboard/.env`):

```bash
PUBLIC_URL=https://tasks.yourcompany.com
APP_NAME=Taskboard
SIGNUP=invite
TRUST_PROXY=1
DEFAULT_TZ=Asia/Dubai

EMAIL_PROVIDER=resend
EMAIL_FROM=Taskboard <tasks@yourcompany.com>
RESEND_API_KEY=re_...

# Optional
OPENROUTER_API_KEY=
AI_MONTHLY_LIMIT=200
SLACK_BOT_TOKEN=
STATUS_TOKEN=<a long random secret, 16+ characters>
LOG_FORMAT=json
```

- Don't set `PORT` or `DB_FILE`: the Docker image already sets them.
- `TRUST_PROXY=1` is right here because Caddy sits in front. It lets the sign-in limit and the activity log see each person's real address.
- Make a random secret with `openssl rand -hex 24`.
- Keep this file private: `sudo chmod 600 /srv/taskboard/.env`.

## 5. Start the app

```bash
sudo docker run -d --name taskboard --restart unless-stopped \
  --env-file /srv/taskboard/.env \
  -p 127.0.0.1:3000:3000 \
  -v /srv/taskboard/data:/data \
  taskboard
```

- `--restart unless-stopped` starts it again after a crash or a server restart.
- `127.0.0.1:3000` means only Caddy, on the same server, can reach the app.
- Check it: `curl http://127.0.0.1:3000/readyz` should answer, and `sudo docker logs taskboard` should show it running.

## 6. Turn on HTTPS with Caddy

Replace `/etc/caddy/Caddyfile` with:

```
tasks.yourcompany.com {
    encode gzip
    reverse_proxy 127.0.0.1:3000
}
```

```bash
sudo systemctl reload caddy
```

Open `https://tasks.yourcompany.com`. If it doesn't load, check that the DNS record points to the Elastic IP and that ports 80 and 443 are open. `sudo journalctl -u caddy -n 50` shows what went wrong.

## 7. Claim the owner account right away

With `SIGNUP=invite`, **the first person to sign up becomes the owner**, and everyone after that needs an invite link. Sign up yourself as soon as the site is up, before you share the address.

Then check:

- [ ] Forgot password sends an email.
- [ ] Two people in two browsers see each other's changes live (this proves Caddy passes live updates through).
- [ ] With AI on: press `A` on a board and ask "What is overdue?".
- [ ] With Slack on: account menu → "Send me a test message".

## 8. Backups

The app saves a full copy of the database every 24 hours to `/srv/taskboard/data/backups` and keeps the last 14. That copy is on the same disk, so if the disk is lost, so are the backups. Add both of these:

- [ ] **Disk snapshots:** EC2 → Elastic Block Store → **Lifecycle Manager** → create a policy that snapshots this server's disk every day and keeps 7 to 14.
- [ ] **A copy in S3:** create a private S3 bucket. Give the server an IAM role that can write to it (EC2 → the instance → Actions → Security → Modify IAM role). Then install the AWS command-line tool (`sudo snap install aws-cli --classic`) and add a nightly copy with `sudo crontab -e`:

  ```
  30 3 * * * aws s3 sync /srv/taskboard/data/backups s3://your-bucket/taskboard-backups --only-show-errors
  ```

To restore, follow "Backups" in the README.

## 9. Know when it's down

- [ ] Add a free monitor (UptimeRobot, Better Stack or Route 53 health checks) for `https://tasks.yourcompany.com/readyz`, set to email you.
- [ ] For more detail: `curl -H "Authorization: Bearer <STATUS_TOKEN>" https://tasks.yourcompany.com/api/status`. A growing `queue.waiting`, or anything under `queue.failed`, means email, webhooks or Slack aren't getting through.

## Updating to a new version

```bash
cd /srv/taskboard/app && sudo git pull
sudo docker build -t taskboard .
sudo docker stop taskboard && sudo docker rm taskboard
# then run the same "docker run" command from step 5
```

The data stays in `/srv/taskboard/data`, so nothing is lost. People see a short "Reconnecting" message, then carry on.

## Everyday admin

```bash
sudo docker logs --tail 100 taskboard                                  # recent log lines
sudo docker exec taskboard node --disable-warning=ExperimentalWarning server/admin.js users    # list accounts
sudo docker exec taskboard node --disable-warning=ExperimentalWarning server/admin.js backup   # back up now
```

## Keep in mind

- Run **one** copy of the app. Live updates live inside that one process, so don't put it behind an auto-scaling group.
- Don't turn on Caddy's response buffering or put a caching CDN in front without checking live updates still work.
- Your AWS bill: a `t3.small` with 20 GB is roughly $20 to $25 a month, plus a little for snapshots and S3.
