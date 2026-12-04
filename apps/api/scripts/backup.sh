#!/usr/bin/env bash
# Daily logical backup with retention. Usage: DATABASE_URL=... BACKUP_DIR=/var/backups/wms ./backup.sh
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
DIR="${BACKUP_DIR:-./backups}"; KEEP_DAYS="${KEEP_DAYS:-14}"
mkdir -p "$DIR"; chmod 700 "$DIR"
FILE="$DIR/wms-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner "$DATABASE_URL" -f "$FILE"
pg_restore --list "$FILE" >/dev/null   # the file must at least be readable
find "$DIR" -name 'wms-*.dump' -mtime +"$KEEP_DAYS" -delete
echo "$FILE"
