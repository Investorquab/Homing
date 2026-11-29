#!/usr/bin/env bash
# Check a Homing server. Prints PASS or FAIL per point and never prints a secret.
#   sudo /opt/homing/current/deploy/scripts/verify.sh homing.example.com
set -uo pipefail
DOMAIN="${1:-}"
fails=0
pass() { echo "PASS  $1"; }
fail() { echo "FAIL  $1"; fails=$((fails+1)); }
check() { if eval "$2" >/dev/null 2>&1; then pass "$1"; else fail "$1"; fi; }

check "service homing is active" "systemctl is-active --quiet homing"
check "service runs as the homing user" "[[ \$(ps -o user= -p \$(systemctl show -p MainPID --value homing)) == homing ]]"
check "homing user has no login shell" "[[ \$(getent passwd homing | cut -d: -f7) == /usr/sbin/nologin ]]"
check "secrets file is root-only (600)" "[[ \$(stat -c '%U %a' /etc/homing/homing.env) == 'root 600' ]]"
check "bot token is set (value not shown)" "grep -Eq '^TELEGRAM_BOT_TOKEN=.+' /etc/homing/homing.env"
check "no .env file inside the release" "! find /opt/homing/current -name '.env' -not -name '.env.example' | grep -q ."
check "app listens on localhost only" "ss -ltn | grep -q '127.0.0.1:8787' && ! ss -ltn | grep -Eq '(0.0.0.0|\\[::\\]|\\*):8787'"
check "health endpoint answers locally" "curl -fsS http://127.0.0.1:8787/healthz"
check "data folder is private (700)" "[[ \$(stat -c '%a' /var/lib/homing) == 700 ]]"
check "no positions on disk" "! grep -Eq '\"(lat|lon)\"' /var/lib/homing/homing.json 2>/dev/null"
check "backup timer is enabled" "systemctl is-enabled --quiet homing-backup.timer"
if [[ -n "$DOMAIN" ]]; then
  check "HTTPS health check (https://$DOMAIN/healthz)" "curl -fsS https://$DOMAIN/healthz"
  check "landing page over HTTPS" "curl -fsS https://$DOMAIN/ | grep -q 'Homing'"
  check "glasses app over HTTPS (/app/)" "curl -fsS https://$DOMAIN/app/ | grep -q '<title>Homing'"
  check "bot info over HTTPS (/api/info)" "curl -fsS https://$DOMAIN/api/info | grep -q botUsername"
  check "HTTP redirects to HTTPS" "curl -sI http://$DOMAIN/ | grep -qiE '^location: https://'"
  check "security headers (nosniff, HSTS)" "curl -sI https://$DOMAIN/ | grep -qi 'x-content-type-options: nosniff' && curl -sI https://$DOMAIN/ | grep -qi 'strict-transport-security'"
  check "API refuses requests without a token" "[[ \$(curl -s -o /dev/null -w '%{http_code}' https://$DOMAIN/api/state) == 401 ]]"
fi
echo
if [[ $fails -eq 0 ]]; then echo "ALL PASS"; else echo "$fails FAILED"; exit 1; fi
