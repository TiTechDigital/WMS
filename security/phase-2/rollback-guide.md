# Rollback guide

Stages 1–5 are code and configuration. Stages 7–12 add additive database migrations 032–036 (none run against production).

| Change | Rollback |
|---|---|
| Dependency patch | Revert `package.json` and `package-lock.json`, redeploy. (Restores the known-vulnerable versions.) |
| CSV safety | Revert `src/lib/csv-safe.ts` and the four exporter edits. |
| Demo safety | Revert `startup-seed.ts`/`server.ts`. For a deliberate temporary demo set `ALLOW_PRODUCTION_DEMO_SEED=I_UNDERSTAND_THIS_CREATES_DEMO_ACCOUNTS` (and then remove it). |
| Printing restrictions | Revert, or set `ALLOW_SERVER_PRINTING=1` with `SERVER_PRINTER_CIDRS`/`SERVER_PRINTER_PORTS`. |
| CI scanning | Delete `.github/workflows/security.yml` and `.github/dependabot.yml`. |
| CSP and headers | Revert `next.config.ts`; to diagnose, rename the header to `Content-Security-Policy-Report-Only`. |
| Edge secret (H1) | Unset `EDGE_ENFORCE`, then `EDGE_SECRETS`/`EDGE_SECRET`. Without them the API falls back to `TRUST_PROXY` behaviour. |
| Device-bound sessions (N1) | Redeploy the previous API (migration 032's columns are ignored). Turn off `operatorsNeedDevice` first if it was on, or Operators without a bound session are refused. |
| MFA (H4) | Set `MFA_ENABLED=0`: inert at once, every sign-in works as before. Tables can stay. A person locked out of their code: another Admin uses `POST /users/:id/mfa-reset`, or an operator removes their `user_mfa` row. |
| RLS and roles (H2) | Point `DATABASE_URL` back at the owner URL (the owner is exempt from RLS): behaviour is identical to before. Policies and functions are additive and may stay. To remove: `ALTER TABLE … DISABLE ROW LEVEL SECURITY` per table, drop policies/functions. |
| Audit integrity (H3) | Redeploy the previous API (the sealing worker stops). Leave the triggers and `audit_seals`; to remove: drop the three `*_no_truncate` triggers and `audit_seals`. Truncating needs `SET LOCAL app.allow_truncate = 'on'`. |
| Backups (M8) | Set `BACKUPS_ENABLED` to anything but `true`; delete the two workflows and scripts. Nothing depends on them. Keep the age private keys and existing backups. |
| Session idle (036) | `SESSION_IDLE_MINUTES=0` disables the check; the column is harmless. |
| Sign-in uniform failure / delay | `LOGIN_DELAY_BASE_MS=0` removes the delay. The uniform failure answer is code: revert `routes/auth.ts` to restore the old 429 lock message (this reintroduces account enumeration). |
| Offline queue ownership | Revert `src/lib/offline-queue.ts` and `src/store/auth.tsx` edits. |
| Interim proxy change | Superseded by the edge secret. |

Database migrations 032–036 are additive. Before relying on a rollback of a migration, take a backup; none of them has been run against production.
