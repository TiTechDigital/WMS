# Test evidence

All results below are from runs in the development sandbox on this branch (PostgreSQL 16 local, Chromium via Playwright). No staging or production evidence exists. Last full run: this session, after the print-policy and demo-layout changes.

| Suite | Command | Result |
|---|---|---|
| Web unit tests | `npx vitest run` (root) | 44 files, 361 tests passed |
| API tests | `cd apps/api && npx vitest run` | 37 files, 314 tests passed |
| API browser tests (real API) | `npm run test:e2e:api` | 52 passed |
| Demo browser tests | `npx next build && npx playwright test --trace off` | 147 passed (run before the last small API-only change, which does not affect the demo build) |
| Type checks | `npx tsc --noEmit` (root and `apps/api`) | clean |
| Lint | `npx next lint` | no warnings |
| Production build | `npx next build` | succeeded |
| Dependency audit | `npm audit` (root and `apps/api`) | 0 vulnerabilities |
| CycloneDX SBOM | `cyclonedx-npm --omit dev` | generated (130 components, web app) |

Security-specific tests added: `trust-proxy.test.ts` (7), `startup-seed.test.ts` (9), `print-policy.test.ts` (19), `csv-safe.test.ts` (32), `e2e/security-headers.spec.ts` and `e2e-api/security-headers.spec.ts` (headers present, zero CSP violations across 12 and 9 screens, plus a control).

**Not executed:** the GitHub workflows; Semgrep, Gitleaks, Trivy; any test of RLS, MFA, device-bound sessions, edge secret, audit chain or backups (not built); anything on Vercel, Render, Neon, real printers or handhelds.

## Stage 7 (N1 device-bound sessions)
* API vitest: 39 files / 339 tests passed (`apps/api`, includes `test/device-sessions.test.ts`). One earlier full run had one failure that did not reproduce in two re-runs; cause unidentified.
* Browser e2e (`playwright.api.config.ts`): full run 45 passed + 1 failed (the handheld switch-off test, whose expectation changed because revoking now ends the session); after updating that assertion, `e2e-api/handheld.spec.ts` 10 passed. The full e2e-api suite was not re-run end to end after the assertion change.

## Stage 8 (H4 MFA)
* API vitest: 40 files / 359 passed (includes `mfa.test.ts`, 20 tests). Root vitest: 45 files / 366 passed. `tsc` clean in both packages; eslint clean for `src`.
* Not executed: browser e2e for the code step / Settings card; anything on Render/Vercel.

## Stage 9 (H2 RLS)
* API vitest as the restricted role `wms_app` (all `buildApp` calls; owner pool only for seeding/inspection): 41 files; `rls.test.ts` 14 tests incl. a negative control. Earlier run during development: 358/359 passing, the single failure being tests whose expected status changed (401 instead of 403 once a revoked device's sessions are gone), updated; final full-suite count recorded below.
* Browser e2e (`npm run test:e2e:api`) with the API running as `wms_app` and the owner URL only for migrations/seeding: **53 passed**.
* Not measured: latency cost of the two extra round trips per scoped statement against a remote database (Neon). Not executed: anything on Render/Neon/Vercel.
* Final API run: 41 files, 372/373 passed on the first full run; the one failure (`ai-tools.test.ts` "orders: pending, blocked by a shortage…") passed on two isolated re-runs (18/18). Together with the one unexplained failure noted under Stage 7, this is an **intermittent failure in the full suite that I have not diagnosed**; it is not known whether it predates these changes.

## Stage 10 (H3 audit integrity)
* `audit-integrity.test.ts` 13 tests; full API suite 42 files / 386 tests passed. `scripts/verify-audit.ts` run on the test database: exit 0. Not run on any real database or under load.

## Stage 11 (M8 backups/DR)
* `backup-selftest.sh`: 10 passed, 0 failed (local PostgreSQL 16, age 1.1.1). Restore verification of an e2e-seeded database: 62 tables, 0 ledger mismatches, audit chain ok, RLS on everywhere.
* Read-only backup role verified manually (dump OK; delete/insert/truncate refused).
* Not executed: GitHub workflows, uploads, any provider, Neon, production-size restore (so no RTO measurement).

## Stage 12 and final run (all on branch `claude/security-hardening`, which contains every stage)
* API vitest (restricted role): **44 files / 398 tests passed**. Root vitest: 46 files / 368 passed. `tsc` clean (root and API); `eslint src` clean.
* Demo browser e2e (`next build` OK, 147 tests): **147 passed**.
* API browser e2e (API as `wms_app`, edge enforcement on): **53 passed**.
* Intermittent failures seen earlier in the full API suite (see Stages 7 and 9) did not recur in this final run; still undiagnosed.
* Not executed anywhere: GitHub workflows (`security`, `backup`, `backup-verify`), Semgrep, Gitleaks, Trivy, Dependabot, anything on Vercel/Render/Neon, real hardware. No browser e2e for the MFA screens.
