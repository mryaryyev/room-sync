#!/usr/bin/env bash
# Dumps the demo database to a gzip file and keeps the last 7 days.
# Run nightly from cron (see README, Deploy). BACKUP_DIR overrides the folder.
set -euo pipefail

cd "$(dirname "$0")/.."
dir="${BACKUP_DIR:-$HOME/backups/room-sync}"
mkdir -p "$dir"
file="$dir/room-sync-$(date -u +%Y%m%d-%H%M).sql.gz"

# Write to a temporary name first, so a failed dump never looks like a good backup.
trap 'rm -f "$file.tmp"' EXIT
docker compose -f compose.prod.yml --env-file .env.production \
  exec -T postgres pg_dump -U room_sync -d room_sync --no-owner | gzip > "$file.tmp"
mv "$file.tmp" "$file"

find "$dir" -name 'room-sync-*.sql.gz' -mtime +6 -delete
echo "saved $file"
