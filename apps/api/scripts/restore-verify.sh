#!/usr/bin/env bash
# Restores an encrypted backup into a throw-away database and checks it. Exit code 0 only if everything checks out.
#   usage:  BACKUP_AGE_IDENTITY_FILE=<private key file> ADMIN_URL=<url that may CREATE DATABASE> ./restore-verify.sh <wms-...dump.age>
# The manifest next to the file (wms-...manifest.json) is checked first: hash of the ciphertext, then counts of the append-only tables.
# The private key is needed only here (a restore machine or the monthly job); the backup job never has it.
set -euo pipefail
FILE="${1:?encrypted backup file}"; : "${BACKUP_AGE_IDENTITY_FILE:?}" "${ADMIN_URL:?}"
MANIFEST="${FILE%.dump.age}.manifest.json"
HERE="$(cd "$(dirname "$0")" && pwd)"
fail() { echo "RESTORE VERIFY FAILED: $*" >&2; exit 1; }

[ -f "$MANIFEST" ] || fail "manifest not found next to the backup ($MANIFEST)"
want="$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$MANIFEST")"
got="$(sha256sum "$FILE" | cut -d' ' -f1)"
[ -n "$want" ] && [ "$want" = "$got" ] || fail "checksum of the backup does not match its manifest (corrupt or replaced)"

TMP="wms_restore_verify_$$"
psql "$ADMIN_URL" -qc "CREATE DATABASE $TMP"
trap 'psql "$ADMIN_URL" -qc "DROP DATABASE IF EXISTS $TMP" >/dev/null 2>&1 || true' EXIT
BASE="${ADMIN_URL%%\?*}"; QS=""; [[ "$ADMIN_URL" == *\?* ]] && QS="?${ADMIN_URL#*\?}"; RESTORE_URL="${BASE%/*}/$TMP$QS"
age -d -i "$BACKUP_AGE_IDENTITY_FILE" "$FILE" | pg_restore --no-owner --no-privileges -d "$RESTORE_URL" || fail "decrypt or restore failed (wrong key, or damaged file)"

# Append-only tables must lie between the counts taken just before and just after the dump.
for t in ledger audit_log; do
  n="$(psql "$RESTORE_URL" -Atc "select count(*) from $t")"
  lo="$(sed -n "s/.*\"countsBefore\":{[^}]*\"$t\":\([0-9]*\).*/\1/p" "$MANIFEST")"; hi="$(sed -n "s/.*\"countsAfter\":{[^}]*\"$t\":\([0-9]*\).*/\1/p" "$MANIFEST")"
  [ -n "$lo" ] && [ -n "$hi" ] || fail "manifest has no counts for $t"
  [ "$n" -ge "$lo" ] && [ "$n" -le "$hi" ] || fail "$t has $n rows after restore, expected between $lo and $hi"
done
(cd "$HERE/.." && DATABASE_URL="$RESTORE_URL" npx tsx scripts/verify-restore.ts) || fail "integrity checks on the restored data failed (see the report above)"
echo "restore OK: $(basename "$FILE")"
