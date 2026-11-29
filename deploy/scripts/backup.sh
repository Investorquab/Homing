#!/usr/bin/env bash
# Back up Homing's data folder (pairings, invites, links: never positions).
set -euo pipefail
SRC=/var/lib/homing/homing.json
DEST=/var/backups/homing
[[ -f "$SRC" ]] || { echo "nothing to back up yet"; exit 0; }
install -d -m 700 "$DEST"
OUT="$DEST/homing-$(date -u +%Y%m%d%H%M%S).json"
cp "$SRC" "$OUT"
chmod 600 "$OUT"
# Integrity check: it must parse and carry the known version.
node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(d.version!==1) process.exit(1)" "$OUT"
ls -1t "$DEST"/homing-*.json | tail -n +31 | xargs -r rm -f
echo "backup ok: $OUT"
