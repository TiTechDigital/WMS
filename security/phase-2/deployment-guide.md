# Deployment guide

**Nothing has been deployed.** Do not deploy without approval. Do each step in staging first when a staging environment exists. Order matters: the application changes are backward compatible, so you can deploy the code first and switch the database role last.

## 0. Before anything
* Take a database backup you have restored at least once (`apps/api/scripts/restore-check.sh` for the old plaintext path; see `backup-recovery.md` for the encrypted path).
* Review and merge the stacked branches in order (see `implementation-status.md`). Merging each one is a decision for you; no PR was opened.

## 1. Code deploy (Vercel + Render), migrations 032–036 apply on API start
Additive migrations: 032 device-bound sessions + `operators_need_device` (off), 033 MFA tables (inert), 034 RLS + definer functions + grants (inert until step 4), 035 audit seals + TRUNCATE triggers, 036 session idle clock. Existing sessions keep working. Session idle timeout (`SESSION_IDLE_MINUTES`, default 120) takes effect immediately: people idle longer than that sign in again. Set `0` to disable.

## 2. Environment variables (Render unless noted)
| Variable | Purpose | Default if unset |
|---|---|---|
| `EDGE_SECRETS` (Render) and `EDGE_SECRET` (Vercel, server-side, **not** `NEXT_PUBLIC_`) | shared secret for the Vercel→Render hop; generate `openssl rand -hex 32`; two values comma-separated on Render allow rotation | no edge check |
| `EDGE_ENFORCE=1` | only after print agents and every client call the **web app's** `/api` URL | off |
| `TRUST_PROXY` | see `docs/OPERATIONS.md` | `1` hop as today |
| `MFA_ENABLED=1`, `MFA_ENCRYPTION_KEY` (64 hex), `MFA_STEP_UP_MINUTES` | MFA; key in the secret store, never the repo | MFA off |
| `SESSION_IDLE_MINUTES`, `LOGIN_DELAY_BASE_MS` | idle limit, first wrong-password delay | 120, 300 |
| `MIGRATION_DATABASE_URL` | owner connection for migrations and seeding (step 4) | falls back to `DATABASE_URL` |
| Do **not** set `ALLOW_PRODUCTION_DEMO_SEED`, `ALLOW_SERVER_PRINTING` | | off |
Remove `SEED_DEMO_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_BIG` (ignored in production anyway).

## 3. Edge secret rollout (H1)
1. Set `EDGE_SECRETS` on Render and `EDGE_SECRET` on Vercel with the **same** value; deploy both. Enforcement is still off.
2. As an Admin open `/api/diagnostics/client-ip`: `viaEdge` must be `true` and `resolvedIp` your real address. If not, stop: the Vercel header assumption (`x-vercel-forwarded-for`) is unverified on this deployment.
3. Repoint print agents to the web app's `/api` URL. Then set `EDGE_ENFORCE=1`. Rotation: add the new secret to the Render list, change Vercel, remove the old one.

## 4. Database roles and RLS (H2), needs your approval and a maintenance window
1. As the owner role (Neon console): `CREATE ROLE wms_app LOGIN PASSWORD '<generated>' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;` then redeploy once so migrations 034/036 grant to it (or run `SELECT apply_runtime_grants();`).
2. Set `MIGRATION_DATABASE_URL` = owner URL, `DATABASE_URL` = `wms_app` URL. Restart. Sign in, open the main screens, run a print job and a handheld pick. If anything shows empty or errors, roll back (`rollback-guide.md`) and read the API log.
3. Verify in staging first that Neon's pooled endpoint works with the role (`set_config(..., true)` inside explicit transactions is expected to work with transaction pooling; not verified).

## 5. MFA (H4)
Generate the key, set `MFA_ENCRYPTION_KEY`, then `MFA_ENABLED=1`. Admins enrol in Settings → Security and store their recovery codes. Only then consider `PUT /auth/mfa/policy {requiredForAdmins:true}`. Record the key's custody in the runbook: losing it forces a reset of everyone's MFA.

## 6. Devices (N1)
Enrolled handhelds are bound at their next sign-in. Turn on `operatorsNeedDevice` (`PUT /device-policy`) only after every Operator's handheld is enrolled.

## 7. Audit integrity (H3)
After a day, run `DATABASE_URL=<owner url> npx tsx apps/api/scripts/verify-audit.ts` and store each company's printed head hash outside the database. Alert on exit code 1.

## 8. Backups (M8)
Follow `backup-recovery.md`: backup role, ≥ 2 age keys with named custodians, provider with retention/immutability, secrets, a manual `workflow_dispatch` run of both workflows, then `BACKUPS_ENABLED=true`.

## 9. CI
Run the `security` workflow once, triage into `security/scans/remediation-tracking.md`, then set `SECURITY_ENFORCE=true`. Enable Dependabot alerts in repository settings.

## Existing demo tenant (do not delete)
Read-only inspection, then deactivate (reversible) after a backup:
```sql
SELECT id, slug, name, created_at FROM tenants WHERE slug = 'demo';
SELECT email, role, active, password_set FROM users WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo') ORDER BY role;
BEGIN;
UPDATE users SET active = false WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo');
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo'));
COMMIT;
```
An account that belongs to a real person is kept and its password reset through the normal flow. Not run by me.
