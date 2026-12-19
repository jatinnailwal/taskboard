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
- [ ] **Advanced details → Metadata** (protects the server's AWS keys):
  - **Metadata accessible:** Enabled
  - **Metadata version:** V2 only (token required)
  - **Metadata response hop limit:** `1`

  Every EC2 server has a metadata service at `169.254.169.254` that hands out the server's AWS keys. "V2 only" means a request needs a token first, which stops the common tricks that make a server fetch an address for an attacker. A hop limit of `1` means the token can't travel past the server itself into the Docker container, so the app can't reach the metadata service at all. The app doesn't need it; the server itself still can (for the S3 copy in step 8).

Then:

- [ ] **Elastic IP:** EC2 → Elastic IPs → Allocate, then Associate it with the server. Without it, the address changes when the server restarts.
- [ ] **DNS:** add an **A record** for `tasks.yourcompany.com` pointing to the Elastic IP.

**Already have a server?** Set the same metadata options on it: EC2 → the instance → **Actions → Instance settings → Modify instance metadata options**, then choose **V2 only (token required)** and hop limit `1`. Or, from a computer with the AWS command-line tool:

```bash
aws ec2 modify-instance-metadata-options --instance-id i-0123456789abcdef0 \
  --http-endpoint enabled --http-tokens required --http-put-response-hop-limit 1
```

It takes effect at once; no restart needed.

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
- Check the metadata service is closed to the app (step 1). This should print `blocked (good)` after a few seconds:

  ```bash
  sudo docker exec taskboard node -e "fetch('http://169.254.169.254/latest/api/token',{method:'PUT',headers:{'x-aws-ec2-metadata-token-ttl-seconds':'60'},signal:AbortSignal.timeout(3000)}).then(r=>console.log('reachable: fix the hop limit',r.status),()=>console.log('blocked (good)'))"
  ```

  On the server itself, `curl -s -o /dev/null -w '%{http_code}\n' http://169.254.169.254/latest/meta-data/` should print `401` (a token is required).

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

- Keep the metadata settings from step 1 (V2 only, hop limit `1`) if you ever rebuild the server or make it from a saved image. The app also refuses webhook addresses that point inside your network, including `169.254.169.254` however it's written, but the metadata settings are the second lock.
- Run **one** copy of the app. Live updates live inside that one process, so don't put it behind an auto-scaling group.
- Don't turn on Caddy's response buffering or put a caching CDN in front without checking live updates still work.
- Your AWS bill: a `t3.small` with 20 GB is roughly $20 to $25 a month, plus a little for snapshots and S3.
