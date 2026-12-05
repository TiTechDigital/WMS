# Remediation tracking

One row per finding, from the Phase 1 audit and from automated scans. Status: OPEN, FIXED, PARTIAL, ACCEPTED (reason required), FALSE-POSITIVE (reason required), BLOCKED (waiting on a decision or a configuration change).

| ID | Source | Finding | Severity | Status | Where fixed / decision | Next step | Owner | Date |
|---|---|---|---|---|---|---|---|---|
| H1 | Phase 1 audit | `TRUST_PROXY=1` meant "trust every forwarding header" (leftmost `X-Forwarded-For` is caller-controlled), so IP rate limits could be evaded | High | PARTIAL | `apps/api/src/config.ts`, `app.ts`, `render.yaml`; tests `trust-proxy.test.ts` | Measure the real hop count after deploy with `/diagnostics/client-ip`; consider a shared-secret header from the frontend proxy | | |
| H5 | Phase 1 audit | next 15.5.28 and nested postcss 8.4.31 advisories | High | FIXED | `package.json` (next 15.5.29, override for next's postcss), lockfile | Keep `npm audit` enforced in CI | | |
| M1 | Phase 1 audit | CSV exports could carry spreadsheet formulas | Medium | FIXED | `src/lib/csv-safe.ts`, exports in `csv.ts`, `billing.ts`, `trace.ts`, `routes/reports.ts` | | | |
| M7 | Phase 1 audit | Demo company/admin seeding allowed in production via env vars | Medium | FIXED | `apps/api/src/startup-seed.ts`, `server.ts`, `render.yaml` | Remove leftover `SEED_*` variables from the host | | |
| M2 | Phase 1 audit | Server-side raw TCP printing to private addresses from the cloud | Medium | FIXED (default) | `apps/api/src/net-policy.ts`, `routes/devices.ts`, print agent | Existing printers without an agent must be given one | | |
| M5 | Phase 1 audit | No CSP / incomplete web security headers | Medium | PARTIAL | `next.config.ts` | Replace `script-src 'unsafe-inline'` with nonces (architectural: dynamic rendering) | | |
| CI | Phase 1 audit | No automated security scanning | Medium | FIXED (reporting) | `.github/workflows/security.yml` | First run, triage, then `SECURITY_ENFORCE=true` | | |

## Scan findings

Add a row per finding after the first workflow run (tool, rule/ID, file, decision).

| Tool | ID / rule | Location | Decision | Reason / fix | Date |
|---|---|---|---|---|---|
