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
