# Implementation status

Branch: `claude/security-remediation` (not merged, not deployed). Statuses use: NOT STARTED / IN PROGRESS / IMPLEMENTED / TESTED / VERIFIED IN STAGING / VERIFIED IN PRODUCTION. Nothing is verified in staging or production: no staging or production environment was touched.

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
| 10 | Audit integrity | H3 | NOT STARTED | High-risk: waiting for approval. Append-only triggers already exist (earlier work) but the application can still disable them; that is the open finding. |
| 11 | Backups and disaster recovery | M8 | NOT STARTED | High-risk: waiting for approval. |
| 12 | Remaining hardening | - | NOT STARTED | Idle timeout, generic auth errors, progressive delays, offline queue cleanup, document handling. CSP and security headers are already TESTED (see `printing-security.md` for none; headers are in `next.config.ts`, evidence in `test-evidence.md`). |

## Honest limits
- No finding is closed in the sense of "verified": that needs staging and production evidence that does not exist.
- The most serious findings (H2 tenant isolation, H3 audit integrity) are **still open**. Until RLS and separate database roles exist, tenant isolation depends on every query remembering its `tenant_id` filter (tested route by route, not enforced by the database).
