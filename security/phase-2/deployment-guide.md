# Deployment guide (for the changes implemented so far)

Nothing has been deployed. Do not deploy without approval. Deploy to a preview/staging first when one exists.

1. **Merge order:** the branch contains stages 1-5 and the interim proxy change. Review the diff, merge to `main`, let Vercel and Render deploy.
2. **Render environment:** remove `SEED_DEMO_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_BIG` (ignored in production now, logged as a warning). Keep `TRUST_PROXY=1` until measured. Do not set `ALLOW_PRODUCTION_DEMO_SEED` or `ALLOW_SERVER_PRINTING`.
3. **Printing:** register a print agent for each warehouse that printed directly from the server; assign each printer to it.
4. **Proxy:** as an Admin open `/api/diagnostics/client-ip` and follow `docs/OPERATIONS.md`.
5. **Frontend:** after deploy check the browser console of the login page, dashboard and handheld for `Content Security Policy` messages; a print agent on a fixed LAN address needs `CSP_EXTRA_CONNECT_SRC` at build time.
6. **GitHub:** run the `security` workflow once manually, triage the artifacts into `security/scans/remediation-tracking.md`, then set `SECURITY_ENFORCE=true`. Enable Dependabot alerts in repository settings.

## Inspecting and safely deactivating an existing demo tenant (do not delete)

Run read-only checks first, against the production database, with a read-only role if you have one (this has **not** been run by me):

```sql
SELECT id, slug, name, created_at FROM tenants WHERE slug = 'demo';
SELECT email, role, active, password_set, created_at FROM users WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo') ORDER BY role;
SELECT count(*) FROM orders WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo');
```

If it is only demo data, deactivate the accounts instead of deleting them (reversible, keeps the audit trail), after taking a database backup:

```sql
BEGIN;
UPDATE users SET active = false WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo');
DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'demo'));
COMMIT;
```

If an account belongs to a real person (for example one created with `SEED_ADMIN_EMAIL`), reset that person's password through the normal reset flow and keep the account. Deleting the tenant's data is a separate decision and is not automated.
