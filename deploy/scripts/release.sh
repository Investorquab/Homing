#!/usr/bin/env bash
# Ship the committed code to the server and switch to it, with automatic rollback.
# Run from the repository root on your own machine:
#   deploy/scripts/release.sh user@server homing.example.com
# Only committed files travel (git archive), so nothing private or uncommitted can leak.
set -euo pipefail

TARGET="${1:-}"; DOMAIN="${2:-}"
[[ -n "$TARGET" && -n "$DOMAIN" ]] || { echo "Usage: deploy/scripts/release.sh user@server <domain>" >&2; exit 1; }
git diff --quiet && git diff --cached --quiet || { echo "Commit or stash your changes first: only committed code is released." >&2; exit 1; }

SHA="$(git rev-parse --short=12 HEAD)"
STAMP="$(date -u +%Y%m%d%H%M%S)"
NAME="$STAMP-$SHA"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
git archive --format=tar.gz -o "$TMP/release.tar.gz" HEAD
echo "== uploading $NAME ($(du -h "$TMP/release.tar.gz" | cut -f1))"
scp -q "$TMP/release.tar.gz" "$TARGET:/tmp/homing-$NAME.tar.gz"

ssh "$TARGET" sudo bash -s -- "$NAME" "$DOMAIN" <<'REMOTE'
set -euo pipefail
NAME="$1"; DOMAIN="$2"
DIR="/opt/homing/releases/$NAME"
PREV="$(readlink -f /opt/homing/current 2>/dev/null || true)"

echo "== backup before release"
[[ -x /opt/homing/current/deploy/scripts/backup.sh ]] && /opt/homing/current/deploy/scripts/backup.sh || true

echo "== unpack and build as the homing user"
install -d -o homing -g homing "$DIR"
tar -xzf "/tmp/homing-$NAME.tar.gz" -C "$DIR"
rm -f "/tmp/homing-$NAME.tar.gz"
chown -R homing:homing "$DIR"
sudo -u homing -H env PATH=/usr/bin:/bin COREPACK_ENABLE_DOWNLOAD_PROMPT=0 bash -c "cd '$DIR' && corepack pnpm install --frozen-lockfile --reporter=silent && corepack pnpm --filter @homing/server build >/dev/null && corepack pnpm --filter @homing/glasses build >/dev/null"
chmod +x "$DIR"/deploy/scripts/*.sh

echo "== switch"
ln -sfn "$DIR" /opt/homing/current.new && mv -T /opt/homing/current.new /opt/homing/current
systemctl restart homing
ok=0
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:8787/healthz >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
if [[ $ok -ne 1 ]]; then
  echo "!! new release did not come up; rolling back" >&2
  journalctl -u homing -n 30 --no-pager >&2 || true
  if [[ -n "$PREV" && -d "$PREV" ]]; then
    ln -sfn "$PREV" /opt/homing/current.new && mv -T /opt/homing/current.new /opt/homing/current
    systemctl restart homing
  fi
  exit 1
fi

echo "== keep the last 5 releases"
ls -1dt /opt/homing/releases/*/ | tail -n +6 | xargs -r rm -rf
echo "== released $NAME"
/opt/homing/current/deploy/scripts/verify.sh "$DOMAIN"
REMOTE
