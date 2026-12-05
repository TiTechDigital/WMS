#!/usr/bin/env bash
# Exercises the backup and restore scripts end to end, including the failure cases. Needs age, pg_dump/pg_restore, psql, node.
#   DATABASE_URL=<a migrated database to back up> ADMIN_URL=<url that may CREATE DATABASE> ./backup-selftest.sh
set -uo pipefail
: "${DATABASE_URL:?}" "${ADMIN_URL:?}"
HERE="$(cd "$(dirname "$0")" && pwd)"; W="$(mktemp -d)"; trap 'rm -rf "$W"' EXIT
age-keygen -o "$W/key.txt" 2>"$W/pub.txt"; PUB="$(grep -o 'age1[a-z0-9]*' "$W/pub.txt" | head -1)"
age-keygen -o "$W/other.txt" 2>/dev/null
pass=0; failn=0
ok()   { echo "PASS  $1"; pass=$((pass+1)); }
bad()  { echo "FAIL  $1"; failn=$((failn+1)); }
expect_fail() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then bad "$name"; else ok "$name"; fi; }
expect_ok()   { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else bad "$name"; fi; }

expect_fail "refuses to run without recipients (no plaintext backup)" env -u BACKUP_AGE_RECIPIENTS BACKUP_DIR="$W/a" "$HERE/backup-encrypted.sh"
expect_fail "refuses a recipient that is not an age public key" env BACKUP_AGE_RECIPIENTS=not-a-key BACKUP_DIR="$W/a" "$HERE/backup-encrypted.sh"
BACKUP_AGE_RECIPIENTS="$PUB" BACKUP_DIR="$W/out" "$HERE/backup-encrypted.sh" >"$W/path" 2>"$W/err" && ok "creates an encrypted backup and manifest" || bad "creates an encrypted backup and manifest: $(cat "$W/err")"
F="$(cat "$W/path")"
age -d -i "$W/key.txt" -o "$W/plain.dump" "$F" 2>/dev/null; if head -c 5 "$W/plain.dump" 2>/dev/null | grep -q PGDMP; then ok "the file decrypts to a pg_dump archive with the private key"; else bad "decrypt"; fi
if grep -a -q PGDMP "$F"; then bad "the stored file is not plaintext"; else ok "the stored file is not plaintext"; fi
if [ "$(stat -c %a "$W/out")" = 700 ]; then ok "backup directory is mode 700"; else bad "backup directory mode"; fi
export BACKUP_AGE_IDENTITY_FILE="$W/key.txt"
expect_ok   "restore-verify passes on an untouched backup" "$HERE/restore-verify.sh" "$F"
expect_fail "restore-verify fails with the wrong private key" env BACKUP_AGE_IDENTITY_FILE="$W/other.txt" "$HERE/restore-verify.sh" "$F"
cp "$F" "$W/damaged.dump.age"; cp "${F%.dump.age}.manifest.json" "$W/damaged.manifest.json"; printf 'X' | dd of="$W/damaged.dump.age" bs=1 seek=200 conv=notrunc 2>/dev/null
expect_fail "restore-verify fails on a damaged file (checksum)" "$HERE/restore-verify.sh" "$W/damaged.dump.age"
rm "${F%.dump.age}.manifest.json"
expect_fail "restore-verify fails without a manifest" "$HERE/restore-verify.sh" "$F"
echo "$pass passed, $failn failed"; [ "$failn" -eq 0 ]
