#!/usr/bin/env bash
# Restore a backup: sudo deploy/scripts/restore.sh /var/backups/homing/homing-YYYYmmddHHMMSS.json
set -euo pipefail
FILE="${1:-}"
[[ -f "$FILE" ]] || { echo "Usage: restore.sh <backup.json>" >&2; ls -1t /var/backups/homing/ 2>/dev/null | head; exit 1; }
node -e "const d=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')); if(d.version!==1) process.exit(1)" "$FILE"
systemctl stop homing
install -o homing -g homing -m 600 "$FILE" /var/lib/homing/homing.json
systemctl start homing
echo "restored $FILE"
