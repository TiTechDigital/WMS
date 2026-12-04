#!/usr/bin/env bash
# Proves a backup restores: loads it into a throw-away database and compares row counts with the source.
# Usage: DATABASE_URL=<source> ADMIN_URL=<superuser url to create databases> ./restore-check.sh <file.dump>
set -euo pipefail
FILE="${1:?backup file}"; : "${DATABASE_URL:?}"; : "${ADMIN_URL:?}"
TMP="wms_restore_check_$$"
psql "$ADMIN_URL" -qc "CREATE DATABASE $TMP"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $TMP" >/dev/null' EXIT
RESTORE_URL="${ADMIN_URL%/*}/$TMP"
pg_restore --no-owner -d "$RESTORE_URL" "$FILE"
Q="select 'ledger', count(*) from ledger union all select 'inventory', count(*) from inventory union all select 'orders', count(*) from orders union all select 'audit_log', count(*) from audit_log order by 1"
diff <(psql "$DATABASE_URL" -Atc "$Q") <(psql "$RESTORE_URL" -Atc "$Q") && echo "restore OK: counts match"
