# Implementation status

All stages are merged to `main` and deployed (Vercel web app, Render API). The stacked stage branches are history only. → `claude/security-hardening`. Statuses use: NOT STARTED / IN PROGRESS / IMPLEMENTED / TESTED / VERIFIED IN STAGING / VERIFIED IN PRODUCTION. Nothing is verified in staging or production: no staging or production environment was touched.

TESTED means: automated tests written for the specific risk pass locally against a real PostgreSQL and (where relevant) a real browser. It is not an independent assessment.

| # | Stage | Finding | Status | Notes |
|---|---|---|---|---|
| 1 | Dependency patch | H5 | TESTED | next 15.5.29 + postcss override; `npm audit` 0 in both lockfiles. Dependabot config IMPLEMENTED (YAML parsed only; first PRs will show it works). See `dependency-security.md`. |
| 2 | CSV security | M1 | TESTED | One shared function used by all four exporters. `csv-security.md`. |
| 3 | Production demo safety | M7 | TESTED | Seeding and demo floor-plan generation blocked in production by default. `deployment-guide.md` has inspection and deactivation steps. |
| 4 | Direct printing restrictions | M2 | TESTED | Off in production; generic errors; audit; size cap; address/port/network allow-lists. `printing-security.md`. |
| 5 | CI security scanning | H5 | IMPLEMENTED | `security.yml` written; **has never run on GitHub**. npm audit and CycloneDX commands run locally; Semgrep, Gitleaks, Trivy not executed anywhere yet. |
| 6 | Proxy / edge-secret design | H1 | TESTED | Edge secret + validated client address + optional enforcement; not yet verified on Vercel/Render. `api-proxy-security.md`. |
| 7 | Device-bound sessions | N1 | TESTED | API tests pass; browser e2e see test-evidence.md |
| 8 | MFA (TOTP) | H4 | TESTED | API tests only; no browser e2e |
| 9 | Database roles and RLS | H2 | TESTED | Local, restricted role; not verified in staging or production; FORCE not enabled |
| 10 | Audit integrity | H3 | TESTED | Async sealing; head hash must be anchored outside the DB |
| 11 | Backups and DR | M8 | TESTED | Scripts tested locally; workflows not executed; no provider selected |
| 12 | Remaining hardening | - | TESTED | Idle timeout, uniform sign-in failure, progressive delay, offline-queue cleanup, document download sandbox, regression tests. CSP/headers earlier. Secret scanning is in CI (never run on GitHub). |

## Production state (as reported by the product owner; not independently verified)
- **RLS (H2): on in production.** `wms_app` created, Render runs with `DATABASE_URL` = `wms_app` and `MIGRATION_DATABASE_URL` = owner; the owner-side privilege checks passed and the app works. FORCE RLS is still not enabled.
- **MFA (H4): enabled** for Admins by the owner (`MFA_ENCRYPTION_KEY` set, `MFA_ENABLED=1`). A "New recovery codes" button was added afterwards.
- **Backups (M8): working.** Encrypted daily backup to a Cloudflare R2 bucket ran green, and the restore verification (Postgres 17 scratch database) ran green. Retention and an alert webhook are owner tasks.
- **Audit anchor (H3 follow-up): implemented and tested locally** (`audit-anchor.sh`, `audit-anchor.yml`, `audit-anchor.test.ts`); not yet run on GitHub.
- **Costs and prices** are hidden from roles below Supervisor in the server responses and the screens (`money.view`, tested).
- **CI security scanning** runs on every push to `main` and weekly; results are in the workflow artifacts and were not reviewed in this session. `npm audit --omit=dev` reports 0 vulnerabilities in both lockfiles (run locally).
- **Edge secret (H1): on in production with `EDGE_ENFORCE=1`** (reported by the owner): the API host refuses direct calls with `edge_required`; the web app works. `TRUST_PROXY` still to be removed after a stable period. Print agents and external webhooks must use the web address.

## Honest limits
- Every status above except the production-state list is local-test evidence. Nothing has had an independent assessment yet.
- RLS: FORCE is not enabled, so anyone holding the owner credentials bypasses it. Keep the owner URL out of the runtime environment.
- Audit trail: the daily external anchor covers everything sealed before the previous anchor; the ledger and serial events are append-only but not hash-sealed.
- MFA covers Admins only; `MFA_ENABLED` is a switch someone with environment access can turn off (the rollback path).
- Restore time (RTO) is unmeasured.
- No browser e2e for the MFA code step or the Settings Security card.
