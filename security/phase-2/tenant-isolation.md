# Tenant isolation (H2): NOT STARTED

**Status:** NOT STARTED. High-risk architectural stage: stopped for approval.

**Current state (inspected, not changed).** Every tenant-owned table has a `tenant_id`, and every route filters by the signed-in user's tenant; some tests prove cross-company access returns 404 (`ledger.test.ts`, `users.test.ts`, `ai-tools.test.ts`, `devices.test.ts`, `automation.test.ts`, `threepl.test.ts`). The database itself enforces nothing: the application connects with one role that owns the tables, so a single forgotten filter would expose another company's data.

**Decisions needed before building** (this is why the stage is paused):
1. **Roles:** `stokka_owner` (owns objects, runs migrations) and `stokka_app` (runtime: no ownership, no BYPASSRLS/SUPERUSER, no TRUNCATE/TRIGGER). On Neon this is done with `CREATE ROLE` from the console; the application's `DATABASE_URL` would change to `stokka_app`, and a second URL for migrations.
2. **Tenant context:** a transaction-local setting (`SET LOCAL app.tenant_id`) set by a wrapper around every request, so a pooled connection cannot carry it to the next request. Every query would need to run inside such a transaction (a larger refactor than it sounds: the code uses the pool directly in many places).
3. **Pre-authentication lookups** (login by company slug and email, invitation and reset tokens, device enrolment codes, agent keys): narrow `SECURITY DEFINER` functions that return one row, owned by `stokka_owner`.
4. **Cross-tenant background work** (automation sender, snapshot worker, realtime hub): a separate `stokka_worker` role or an explicit per-tenant loop.
5. **Rollout:** ENABLE RLS without FORCE first (owner bypasses; used for migrations), run the whole suite as `stokka_app`, stage, then consider FORCE only with approval.

**Tests planned:** two-tenant suite as listed in the brief (products, orders, stock movements, users, modify, delete, documents, realtime, missing context, pooled-connection reuse).

**Tests performed:** none for RLS.
