#!/usr/bin/env bash
# Nightly SQLite snapshot of the Triply Links database, taken inside the container with .backup (consistent
# while the app is running), then copied to the backup bucket. Cron example: 0 2 * * * /opt/triply-links/triply/backup-sqlite.sh
# Usage: BACKUP_BUCKET=gs://triply-backups/triply-links triply/backup-sqlite.sh [compose-project-dir]
set -euo pipefail
DIR=${1:-$(cd "$(dirname "$0")/.." && pwd)}
STAMP=$(date -u +%Y%m%dT%H%M%SZ); OUT="/backups/kutt-$STAMP.sqlite"
cd "$DIR"
docker compose -f triply/docker-compose.triply.yml exec -T kutt sh -c "apk add --no-cache sqlite >/dev/null 2>&1 || true; sqlite3 /var/lib/kutt/data.sqlite \".backup '$OUT'\""
echo "snapshot: triply/backups/kutt-$STAMP.sqlite"
if [ -n "${BACKUP_BUCKET:-}" ]; then gsutil -q cp "triply/backups/kutt-$STAMP.sqlite" "$BACKUP_BUCKET/" && echo "uploaded to $BACKUP_BUCKET"; fi
find triply/backups -name 'kutt-*.sqlite' -mtime +14 -delete
# Restore: stop kutt, copy the snapshot over /var/lib/kutt/data.sqlite in the kutt_sqlite volume, start kutt.
