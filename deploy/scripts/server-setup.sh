#!/usr/bin/env bash
# One-time server setup for Homing. Run as root on Ubuntu 22.04/24.04 or Debian 12.
#   sudo bash server-setup.sh homing.example.com
# Safe to re-run: every step checks before it changes anything.
set -euo pipefail

DOMAIN="${1:-}"
if [[ -z "$DOMAIN" || ! "$DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]]; then
  echo "Usage: sudo bash server-setup.sh <your-domain>   (its DNS A/AAAA record must point at this server)" >&2
  exit 1
fi
[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)." >&2; exit 1; }
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

echo "== packages"
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https iproute2 >/dev/null

# The service runs /usr/bin/node as the homing user, so Node must be a system
# install (a per-user nvm install is not visible to that user).
if [[ ! -x /usr/bin/node ]] || [[ "$(/usr/bin/node -p 'process.versions.node.split(".")[0]')" -lt 22 ]]; then
  echo "== Node.js 22 (system-wide)"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
[[ -x /usr/bin/corepack ]] || /usr/bin/npm install -g corepack >/dev/null
/usr/bin/corepack enable >/dev/null 2>&1 || true

if ! command -v caddy >/dev/null; then
  echo "== Caddy"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

echo "== user and folders"
id homing >/dev/null 2>&1 || useradd --system --home /opt/homing --shell /usr/sbin/nologin homing
install -d -o homing -g homing -m 755 /opt/homing /opt/homing/releases
install -d -o homing -g homing -m 700 /var/lib/homing
install -d -o root -g root -m 700 /var/backups/homing /etc/homing
if [[ ! -f /etc/homing/homing.env ]]; then
  install -o root -g root -m 600 "$HERE/homing.env.example" /etc/homing/homing.env
  echo "   created /etc/homing/homing.env: put the bot token in it (sudo nano /etc/homing/homing.env)"
fi
chmod 600 /etc/homing/homing.env

echo "== systemd"
install -m 644 "$HERE/homing.service" /etc/systemd/system/homing.service
install -m 644 "$HERE/homing-backup.service" /etc/systemd/system/homing-backup.service
install -m 644 "$HERE/homing-backup.timer" /etc/systemd/system/homing-backup.timer
systemctl daemon-reload
systemctl enable homing.service >/dev/null 2>&1
systemctl enable --now homing-backup.timer >/dev/null 2>&1

echo "== Caddy site"
# Replace Caddy's stock placeholder site (it serves a demo page on :80).
if grep -q 'root \* /usr/share/caddy' /etc/caddy/Caddyfile 2>/dev/null; then
  cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.orig
  : > /etc/caddy/Caddyfile
fi
if ! grep -q "^$DOMAIN {" /etc/caddy/Caddyfile 2>/dev/null; then
  sed "s/homing.example.com/$DOMAIN/" "$HERE/Caddyfile.example" | grep -v '^#' >> /etc/caddy/Caddyfile
fi
caddy validate --config /etc/caddy/Caddyfile >/dev/null
systemctl reload caddy || systemctl restart caddy

echo "== firewall"
if command -v ufw >/dev/null && ufw status | grep -q active; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
  echo "   ufw: 80 and 443 open (port 8787 stays closed: the app listens on 127.0.0.1)"
fi

echo "Done. Next: fill /etc/homing/homing.env, then run deploy/scripts/release.sh from your machine."
