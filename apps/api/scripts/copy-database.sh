#!/usr/bin/env bash
# Copies everything (tables, rows, functions, permissions) from one Postgres database to a new one, then compares the row counts.
# The old database is only read. Addresses and passwords are typed at the prompts (not shown, not saved in the shell history).
# Both addresses are the OWNER's, direct (no "-pooler" in the host name). Stop the API first so nothing is written during the copy.
set -euo pipefail
command -v pg_dump >/dev/null && command -v pg_restore >/dev/null && command -v psql >/dev/null || { echo "Install the Postgres client tools first (Arch: sudo pacman -S postgresql-libs)." >&2; exit 1; }
ask() { local v; read -rsp "$2: " v; echo >&2; printf -v "$1" '%s' "$v"; }
[ -n "${OLD_URL:-}" ] || ask OLD_URL "OLD database, owner address"
[ -n "${NEW_URL:-}" ] || ask NEW_URL "NEW database, owner address"
[ -n "${APP_PASSWORD:-}" ] || ask APP_PASSWORD "Password for wms_app on the new database (16+ letters and digits)"
export APP_PASSWORD
[ "$OLD_URL" != "$NEW_URL" ] || { echo "The two addresses are the same." >&2; exit 1; }
[ "${#APP_PASSWORD}" -ge 16 ] || { echo "The wms_app password is too short." >&2; exit 1; }
q() { psql "$1" -v ON_ERROR_STOP=1 -qAt -c "$2"; }

q "$OLD_URL" "SELECT 1" >/dev/null || { echo "The old database does not answer (quota still exceeded?). Nothing was changed." >&2; exit 1; }
if [ "$(q "$NEW_URL" "SELECT to_regclass('public.tenants') IS NOT NULL")" = t ] && [ "$(q "$NEW_URL" "SELECT count(*) FROM tenants WHERE slug <> 'stokka-review'")" != 0 ]; then
  echo "The new database already holds real companies: refusing to overwrite it." >&2; exit 1
fi

umask 077; WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
pg_dump --format=custom --no-owner --schema=public "$OLD_URL" -f "$WORK/db.dump"
# The new database already has the "public" schema; default privileges belong to the host's own admin role.
pg_restore -l "$WORK/db.dump" | grep -vE " SCHEMA - public | COMMENT - SCHEMA public | DEFAULT ACL " > "$WORK/list"

# The runtime role must exist before its permissions are restored.
psql "$NEW_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
SELECT 'CREATE ROLE wms_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') \gexec
\getenv pw APP_PASSWORD
ALTER ROLE wms_app LOGIN PASSWORD :'pw';
SQL
# Tables left by a first start of the API are replaced: at most they hold the sample company for app reviewers ('stokka-review'), checked above.
if [ "$(q "$NEW_URL" "SELECT to_regclass('public.tenants') IS NOT NULL")" = t ]; then q "$NEW_URL" "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO PUBLIC" >/dev/null; fi
q "$NEW_URL" "CREATE EXTENSION IF NOT EXISTS btree_gist" >/dev/null
pg_restore --no-owner --single-transaction --exit-on-error -L "$WORK/list" -d "$NEW_URL" "$WORK/db.dump"

COUNTS="SELECT c.relname || ' ' || (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I', c.relname), false, true, '')))[1]::text
  FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' ORDER BY c.relname"
q "$OLD_URL" "$COUNTS" > "$WORK/old.txt"; q "$NEW_URL" "$COUNTS" > "$WORK/new.txt"
if diff "$WORK/old.txt" "$WORK/new.txt"; then
  echo "OK: $(wc -l < "$WORK/new.txt") tables copied, every row count matches."
else
  echo "Row counts differ (above: < old, > new). Do not switch over yet." >&2; exit 1
fi
