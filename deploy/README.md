# Deploying Homing

This guide is for whoever runs the server. Homing is one small Node.js service that does three jobs:
- it runs the Telegram bot;
- it serves the API the glasses call;
- it hosts the landing page (`/`) and the browser version of the glasses app (`/app/`).

It sits behind Caddy, which handles HTTPS.

## What you need

- A Linux server: Ubuntu 22.04 or 24.04, or Debian 12. 1 vCPU and 1 GB RAM are plenty.
- A domain or subdomain whose DNS A (and AAAA, if you use IPv6) record points at the server, for example `homing.example.com`.
- A bot token from [@BotFather](https://t.me/BotFather):
  - Send `/newbot`, pick a name and a username.
  - Keep the token secret. Never paste it into a chat or commit it.
- Optional: an API key for an OpenAI-compatible speech-to-text service (Groq, OpenAI, or your own Whisper server), for voice replies. Without it, voice replies are off and everything else works.
- SSH access to the server as root, or as a user with passwordless sudo. `release.sh` runs `sudo` over a non-interactive SSH session, so it cannot type a sudo password.

## Layout on the server

| Path | What it is | Owner, mode |
|---|---|---|
| `/opt/homing/releases/<time>-<commit>/` | one folder per release, built on the server | `homing`, 755 |
| `/opt/homing/current` | link to the live release | |
| `/etc/homing/homing.env` | the bot token and settings | `root`, 600 |
| `/var/lib/homing/homing.json` | pairings, invites and links. **Never positions.** | `homing`, 600 (folder 700) |
| `/var/backups/homing/` | daily backups, the last 30 kept | `root`, 700 |
| `/etc/systemd/system/homing.service` | the hardened service | |
| `/etc/caddy/Caddyfile` | HTTPS reverse proxy to `127.0.0.1:8787` | |

The service runs as the `homing` system user, which has no login shell. Inside the service:
- the system is read-only;
- it can write only to `/var/lib/homing`;
- it has no capabilities;
- it listens on localhost only.

## First deploy

1. **Copy the kit to the server and run the one-time setup.** It installs Node.js 22, pnpm and Caddy, and creates the user, the folders, the service, the backup timer and the Caddy site. It is safe to re-run.

   ```bash
   scp -r deploy user@server:/tmp/homing-deploy
   ```

   ```bash
   ssh -t user@server sudo bash /tmp/homing-deploy/scripts/server-setup.sh homing.example.com
   ```

2. **Put the bot token in the secrets file, on the server only.** Open the file in an editor, so the token never goes through your shell history or this repository:

   ```bash
   ssh -t user@server sudo nano /etc/homing/homing.env
   ```

3. **Release the committed code.** Run this from the repository root on your machine. It does the following:
   1. archives `HEAD` (only committed files travel) and uploads it;
   2. builds it on the server as the `homing` user;
   3. backs up the data and switches the `current` link;
   4. restarts the service and waits for the health check;
   5. rolls back automatically if the new release does not come up;
   6. runs the verify script.

   ```bash
   deploy/scripts/release.sh user@server homing.example.com
   ```

4. **Check it.** The verify script prints PASS or FAIL for each point and never prints a secret:
   - the service and its user;
   - the permissions on the secrets file;
   - that the app listens on localhost only;
   - the health endpoint and the pages over HTTPS;
   - the HTTP-to-HTTPS redirect and the security headers;
   - that the API refuses requests without a token;
   - that no positions are on disk;
   - the backup timer.

   ```bash
   ssh user@server sudo /opt/homing/current/deploy/scripts/verify.sh homing.example.com
   ```

5. **Try it for real.** Open `https://homing.example.com/app/`, choose "Pair with Telegram" and send the code to your bot. Then send `/meet` and open the link from a second Telegram account.

6. **Package the glasses app** (on your machine) with your server baked in. The server address is also the only host the app is allowed to call:

   ```bash
   HOMING_SERVER=https://homing.example.com pnpm --filter @homing/glasses pack
   ```

   This produces `apps/glasses/homing.ehpk`. You can upload it on the Even Hub portal, or test it with `evenhub qr --url https://homing.example.com/app/` and the Even Realities app.

## Updates

Commit, then run the same release command. Releases older than the last five are deleted.

```bash
deploy/scripts/release.sh user@server homing.example.com
```

## Day to day

| Task | Command (on the server) |
|---|---|
| Status | `sudo systemctl status homing` |
| Logs (no positions or tokens are logged) | `sudo journalctl -u homing -f` |
| Restart | `sudo systemctl restart homing` |
| Back up now | `sudo /opt/homing/current/deploy/scripts/backup.sh` |
| Verify | `sudo /opt/homing/current/deploy/scripts/verify.sh homing.example.com` |
| Roll back by hand | `sudo ln -sfn /opt/homing/releases/<older> /opt/homing/current && sudo systemctl restart homing` |

## Restore

Backups hold only the pairings, invites and links. Live positions are in memory and are never backed up, by design. To restore a backup:

```bash
sudo /opt/homing/current/deploy/scripts/restore.sh /var/backups/homing/homing-YYYYmmddHHMMSS.json
```

The script checks the file before it stops the service, swaps the file in and starts the service again.

## If a secret leaks

- **Bot token:**
  1. In @BotFather, send `/revoke` and pick the bot. This creates a new token and the old one stops working.
  2. Put the new token in `/etc/homing/homing.env`.
  3. Run `sudo systemctl restart homing`.
- **Speech-to-text key:** revoke it in that provider's console, put the new key in the same file, and restart the service.
- **A device token** (the token on a pair of glasses): the wearer sends `/forget` to the bot, or chooses "Unpair glasses" in the app's menu. Either one deletes it on the server.

## Firewall

Only ports 22, 80 and 443 need to be open. The app's port, 8787, stays closed, because the app listens on 127.0.0.1. If you use `ufw`, the setup script opens 80 and 443 for you.
