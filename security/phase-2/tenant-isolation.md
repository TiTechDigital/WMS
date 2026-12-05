# Tenant isolation (H2): PostgreSQL row-level security

**Status:** TESTED locally (restricted role, API suite and browser e2e). NOT verified in staging or production. **No production change has been made**: the application keeps working as the owner role until an operator creates the runtime role and switches `DATABASE_URL` (see deployment).

## Finding and original risk
Every route filtered by the signed-in user's company, but the database enforced nothing: the application connected as a role that owns the tables, so one forgotten `WHERE tenant_id = …` (or an injection) would expose another company's data.

## Design
* **Two roles.** The *owner* role owns every object and runs migrations, seeding and backups; it is exempt from RLS (policies are **not** FORCEd, deliberately: migrations and seeds keep working; FORCE is a later, separate decision). The *runtime* role `wms_app` owns nothing, is not SUPERUSER, has no BYPASSRLS, no CREATE, and no TRUNCATE/TRIGGER/REFERENCES. It cannot create or delete companies (no grant, no policy) and has no access to `schema_migrations`. It can only SELECT/INSERT `audit_log`, `ledger`, `serial_events` (append-only; the existing triggers remain as a second layer; Stage 10 builds on this).
* **Policies** (migration `034_rls.sql`, function `apply_rls()`): every table with a `tenant_id` column gets `USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())`, so rows of another company can be neither read, nor written, nor moved into the company. `tenants` is SELECT/UPDATE for the current company only. Tables that hang off a person (`sessions`, `user_sites`, `user_mfa`, `mfa_recovery_codes`, `password_resets`) are scoped through `users`. `app_tenant()` reads the transaction-local setting `app.tenant_id`; unset means NULL, which matches nothing: **fail closed**. `migrate()` re-runs `apply_rls()` and `apply_runtime_grants()` after every run, so a table added later is covered automatically; a test fails if any table lacks RLS and a policy.
* **Tenant context** (`src/db.ts`): `TenantPool` (a `pg.Pool` subclass, a drop-in `Db`) plus `AsyncLocalStorage`. Inside `runAsTenant(tenantId, fn)` every statement runs in its own transaction `BEGIN; SELECT set_config('app.tenant_id', <uuid>, true) … COMMIT` (the `true` makes it transaction-local, so it cannot survive to the next user of a pooled connection; tested on a one-connection pool, after errors and after `withTx`). `withTx` gets the setting at `BEGIN`. The tenant id is validated as a UUID before it is placed in the statement. Fastify's `preHandler` enters the scope for the signed-in person's company, so every route runs as that company; code outside any scope sees nothing.
* **Pre-authentication lookups** are narrow `SECURITY DEFINER` functions (fixed `search_path`, `EXECUTE` revoked from PUBLIC and granted to the runtime role only): `auth_session_user(hash)`, `auth_login_user(slug,email)`, `auth_reset_user(hash)`, `auth_agent(id)`, `auth_agent_enroll(code_hash, token_hash)`, `auth_automation_endpoint(id)`, `list_tenant_ids()`. Each returns at most the one row (or id list) it is named for. After the lookup the request enters that company's scope.
* **Background work:** the automation sender and the stock-snapshot worker list companies (`list_tenant_ids()`) and work in each company's scope. Startup migration and seeding use the owner connection (`MIGRATION_DATABASE_URL`, falling back to `DATABASE_URL`).

## Files changed
`apps/api/migrations/034_rls.sql`, `src/db.ts`, `src/migrate.ts`, `src/server.ts`, `src/auth/sessions.ts`, `src/plugins/auth.ts`, `src/routes/auth.ts`, `src/routes/devices.ts`, `src/routes/automation.ts`, `src/services/automation.ts`, `src/services/reporting.ts`; tests `test/rls.test.ts` (new), `test/helpers.ts`, `test/global-setup.ts` and the files that build the app (now on the restricted role); `playwright.api.config.ts` (API runs as the restricted role).

## Tests performed (actual)
* `test/rls.test.ts` (14 tests, two companies): role attributes (not super/bypassrls/owner), no TRUNCATE/TRIGGER/REFERENCES on any table, append-only privileges, destructive statements refused (`TRUNCATE`, `UPDATE audit_log`, `DROP`, `DISABLE ROW LEVEL SECURITY`, `SET ROLE`); coverage guard and `apply_rls()` on a new table; fail-closed with no company; reads, inserts, updates, deletes and `tenant_id` moves across companies refused or invisible; `sessions` scoped through users; pre-login functions return only their columns; setting never leaks (single-connection pool, error, withTx, rollback); 60 concurrent two-company requests; API-level cross-company access by id returns 404; **negative control**: with RLS switched off on a table the isolation check does detect the leak.
* **The entire existing API suite runs as the restricted role** (every `buildApp` call uses it; seeding and inspection use the owner). Results are in `test-evidence.md`.
* Browser e2e (`npm run test:e2e:api`) with the API running as `wms_app`: see `test-evidence.md`.

## Limitations (honest)
* **FORCE ROW LEVEL SECURITY is not enabled.** Anyone holding the owner credentials bypasses RLS. Production must keep the owner URL out of the runtime environment.
* Each statement inside a scope costs two extra round trips (`BEGIN+set_config`, `COMMIT`); multi-statement `withTx` pays it once. Not yet measured against Neon latency. See the performance note in the test evidence.
* Statements outside any scope (new code that forgets `runAsTenant`) return nothing rather than leak: a bug there shows as missing data, not exposure. The suite found three such places (automation inbound endpoint, device check in the auth hook, snapshot worker) which are fixed; code paths no test exercises could hide others.
* Raw SQL or definer functions are the weak points: the seven functions are intentionally small, but they are privileged by design.
* The realtime hub's LISTEN connection and `/health` are unscoped by design.
* Supabase/Neon specifics (role creation through the console, pooler "transaction mode" compatibility with `set_config(..., true)`) are **not verified**; transaction-local settings are compatible with transaction pooling in principle.

## Deployment (do not run without approval)
1. As the Neon owner role: `CREATE ROLE wms_app LOGIN PASSWORD '<generated>' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;` (store the password in the secret manager, never in the repository).
2. Deploy the new API build with the **owner** URL still in `DATABASE_URL`. Migration 034 runs; it enables RLS and grants (the owner is exempt, so behaviour is unchanged).
3. On Render set `MIGRATION_DATABASE_URL` = the owner URL and change `DATABASE_URL` to the `wms_app` URL. Restart. Check `/health`, sign in, and run the checks in `rollback-guide.md`.
4. Verify in staging first. Consider `FORCE` only after a separate review.

## Rollback
Point `DATABASE_URL` back at the owner role (RLS is bypassed, behaviour identical to before). Migration 034 is additive and can stay; to remove: `ALTER TABLE … DISABLE ROW LEVEL SECURITY` for each table and drop the policies/functions.
