#!/usr/bin/env bash
# Nightly database backup, keeps 30 days.
# Cron (crontab -e):  30 2 * * * /home/jhapphubadmin/assetpro/deploy/backup.sh >> /home/jhapphubadmin/backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)"

BACKUP_DIR="${BACKUP_DIR:-$HOME/backups}"
STAMP="$(date +%Y-%m-%d_%H%M)"
mkdir -p "$BACKUP_DIR"

pg_dump "$DATABASE_URL" --no-owner --no-acl -Fc -f "$BACKUP_DIR/assetpro_db_$STAMP.dump"

# Uploaded asset documents and drawings (server/documents.ts).
FILES_DIR="$(grep -E '^FILES_DIR=' .env | cut -d= -f2- || true)"
FILES_DIR="${FILES_DIR:-$HOME/assetpro-files}"
if [ -d "$FILES_DIR" ]; then
  tar -czf "$BACKUP_DIR/assetpro_files_$STAMP.tar.gz" -C "$(dirname "$FILES_DIR")" "$(basename "$FILES_DIR")"
fi

find "$BACKUP_DIR" -name 'assetpro_*' -mtime +30 -delete
echo "$(date -Is) assetpro backup ok: $STAMP"
