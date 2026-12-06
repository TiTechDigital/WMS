#!/usr/bin/env bash
# Daily anchor for the audit trail. Run with the READ-ONLY backup credential (see backup-role.sql), never the owner.
#   usage: DATABASE_URL=<read-only url> ./audit-anchor.sh <dir>
# <dir>/previous.json (optional) is the anchor stored last time, OUTSIDE the database. Every seal it names must still exist with the
# same hash: that is what makes the removal or rewriting of the newest seals detectable. On success the new anchor is written to
# <dir>/current.json for the caller to store. Exit 1 = something that was sealed before is gone or different.
set -euo pipefail
: "${DATABASE_URL:?}"
DIR="${1:?directory}"; mkdir -p "$DIR"
q() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -At -F'|' -c "$1"; }

fail=0
if [ -s "$DIR/previous.json" ]; then
  while IFS='|' read -r tenant seal hash; do
    [ -n "$tenant" ] || continue
    if [ "$(q "select count(*) from tenants where id = '$tenant'")" = "0" ]; then echo "note: company $tenant no longer exists (its seals went with it)"; continue; fi
    found="$(q "select count(*) from audit_seals where tenant_id = '$tenant' and id = $seal and seal_hash = '$hash'")"
    if [ "$found" != "1" ]; then echo "MISMATCH: company $tenant seal $seal (hash $hash) is missing or different" >&2; fail=1; fi
  done < <(jq -r '.heads[] | "\(.tenant)|\(.seal)|\(.hash)"' "$DIR/previous.json")
fi

q "select coalesce(json_agg(json_build_object('tenant', tenant_id, 'seal', last_seal, 'hash', head) order by tenant_id), '[]'::json) from (select tenant_id, max(id) as last_seal, (array_agg(seal_hash order by id desc))[1] as head from audit_seals group by tenant_id) h" \
  | jq --arg at "$(date -u +%FT%TZ)" '{createdAt: $at, heads: .}' > "$DIR/current.json"

if [ "$fail" = "1" ]; then echo "AUDIT ANCHOR CHECK FAILED: sealed history changed since $(jq -r .createdAt "$DIR/previous.json")" >&2; exit 1; fi
echo "audit anchor ok: $(jq '.heads | length' "$DIR/current.json") company head(s) recorded"
