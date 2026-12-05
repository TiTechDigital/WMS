# Rollback guide

All changes so far are code and configuration files; no database migration was added and no production data is touched.

| Change | Rollback |
|---|---|
| Dependency patch | Revert `package.json` and `package-lock.json`, redeploy. (Restores the known-vulnerable versions.) |
| CSV safety | Revert `src/lib/csv-safe.ts` and the four exporter edits. |
| Demo safety | Revert `startup-seed.ts`/`server.ts`. For a deliberate temporary demo set `ALLOW_PRODUCTION_DEMO_SEED=I_UNDERSTAND_THIS_CREATES_DEMO_ACCOUNTS` (and then remove it). |
| Printing restrictions | Revert, or set `ALLOW_SERVER_PRINTING=1` with `SERVER_PRINTER_CIDRS`/`SERVER_PRINTER_PORTS`. |
| CI scanning | Delete `.github/workflows/security.yml` and `.github/dependabot.yml`. |
| CSP and headers | Revert `next.config.ts`; to diagnose, rename the header to `Content-Security-Policy-Report-Only`. |
| Interim proxy change | Revert (this restores the spoofable behaviour). |

Rollback for RLS, MFA, device-bound sessions, audit protection and backups will be written with each of those stages; none exists yet.
