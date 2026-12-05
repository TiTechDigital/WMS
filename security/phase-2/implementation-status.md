# Implementation status

Branches (stacked, each built on the previous; none merged, nothing deployed): `claude/security-remediation` → `claude/security-edge-secret` → `claude/security-device-sessions` → `claude/security-mfa` → `claude/security-rls` → `claude/security-audit-integrity` → `claude/security-backups` → `claude/security-hardening`. Statuses use: NOT STARTED / IN PROGRESS / IMPLEMENTED / TESTED / VERIFIED IN STAGING / VERIFIED IN PRODUCTION. Nothing is verified in staging or production: no staging or production environment was touched.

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

## Honest limits
- No finding is closed in the sense of "verified": that needs staging and production evidence that does not exist. Every status above is local-test evidence only.
- **H2 (RLS) only takes effect when an operator creates the `wms_app` role and points `DATABASE_URL` at it**; until then the app still runs as the owner and nothing is enforced by the database. FORCE RLS is not enabled.
- H3's seal chain detects after-the-fact change; the newest seals can only be protected by anchoring the head hash outside the database.
- H4 MFA is behind `MFA_ENABLED`; the flag off disables the second factor for enrolled people (rollback path).
- M8: no storage provider selected; the workflows have never run; RTO unmeasured.
- GitHub workflows (`security`, `backup`, `backup-verify`), Semgrep, Gitleaks, Trivy and Dependabot have never executed.
- Two intermittent failures were seen in the full API suite (once in `device-sessions`, once in `ai-tools`); each passed when re-run alone. Cause not diagnosed.
- No browser e2e for the MFA code step or the Settings Security card.
