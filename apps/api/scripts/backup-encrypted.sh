#!/usr/bin/env bash
# Encrypted logical backup. Provider-neutral: this script only produces an encrypted file and a manifest; where the file goes is the
# job of BACKUP_UPLOAD_CMD (any command that takes the file path), which is not set by default, so nothing leaves the machine unless an operator configures it.
#
#   DATABASE_URL          read-only backup role (see backup-role.sql); never the application's runtime or owner credentials
#   BACKUP_AGE_RECIPIENTS comma-separated age PUBLIC keys (required). The private keys are not on this machine: see docs / backup-recovery.md
#   BACKUP_DIR            staging directory (default ./backups, mode 700)
#   BACKUP_UPLOAD_CMD     optional, e.g. 'rclone copyto "$1" remote:bucket/"$(basename "$1")"'; run with the file path as $1, then the manifest
#   KEEP_DAYS             local staging retention (default 7). Remote retention/immutability is configured at the storage provider.
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL (the read-only backup role)}"
: "${BACKUP_AGE_RECIPIENTS:?set BACKUP_AGE_RECIPIENTS (age public keys). Refusing to write an unencrypted backup.}"
DIR="${BACKUP_DIR:-./backups}"; KEEP_DAYS="${KEEP_DAYS:-7}"
umask 077; mkdir -p "$DIR"; chmod 700 "$DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$DIR/wms-$STAMP.dump.age"; MANIFEST="$DIR/wms-$STAMP.manifest.json"

RECIP=(); IFS=',' read -ra KEYS <<<"$BACKUP_AGE_RECIPIENTS"
for k in "${KEYS[@]}"; do k="$(echo "$k" | tr -d '[:space:]')"; [[ "$k" == age1* ]] || { echo "BACKUP_AGE_RECIPIENTS must hold age public keys (age1...)" >&2; exit 2; }; RECIP+=(-r "$k"); done

COUNTS="select 'tenants', count(*) from tenants union all select 'users', count(*) from users union all select 'inventory', count(*) from inventory union all select 'orders', count(*) from orders union all select 'ledger', count(*) from ledger union all select 'audit_log', count(*) from audit_log order by 1"
before="$(psql "$DATABASE_URL" -At -F"|" -c "$COUNTS")"
# The dump streams straight into age: a plaintext dump is never written to disk.
pg_dump --format=custom --no-owner --no-privileges "$DATABASE_URL" | age "${RECIP[@]}" -o "$FILE"
after="$(psql "$DATABASE_URL" -At -F"|" -c "$COUNTS")"
[ -s "$FILE" ] || { echo "backup is empty" >&2; rm -f "$FILE"; exit 1; }
SUM="$(sha256sum "$FILE" | cut -d' ' -f1)"
MIG="$(psql "$DATABASE_URL" -Atc "select count(*) from schema_migrations" 2>/dev/null || echo unknown)"
HEADS="$(psql "$DATABASE_URL" -Atc "select tenant_id || ':' || (array_agg(seal_hash order by id desc))[1] from audit_seals group by tenant_id" 2>/dev/null | paste -sd, - || true)"
to_json() { awk -F'|' 'BEGIN{printf "{"} {printf "%s\"%s\":%s", (NR>1?",":""), $1, $2} END{printf "}"}' <<<"$1"; }
cat >"$MANIFEST" <<JSON
{"file":"$(basename "$FILE")","sha256":"$SUM","bytes":$(stat -c %s "$FILE"),"createdAt":"$STAMP","migrations":"$MIG","countsBefore":$(to_json "$before"),"countsAfter":$(to_json "$after"),"auditSealHeads":"$HEADS"}
JSON
echo "$FILE"
if [ -n "${BACKUP_UPLOAD_CMD:-}" ]; then
  bash -c "$BACKUP_UPLOAD_CMD" _ "$FILE"
  bash -c "$BACKUP_UPLOAD_CMD" _ "$MANIFEST"
fi
find "$DIR" -name 'wms-*.dump.age' -mtime +"$KEEP_DAYS" -delete; find "$DIR" -name 'wms-*.manifest.json' -mtime +"$KEEP_DAYS" -delete
