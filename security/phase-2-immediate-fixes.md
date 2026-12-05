# Phase 2: immediate security fixes

Branch `claude/security-remediation` (from `main` at 59638ed). Nothing here was deployed, and no production setting, environment variable or database was touched. No schema change. No certification or compliance is claimed.

## Summary

| Item | Status |
|---|---|
| H1 Trusted proxy / IP spoofing | **PARTIALLY FIXED**: the spoofable setting is gone; the correct production hop count must be measured after deploy |
| H5 Next.js / PostCSS vulnerabilities | **FIXED** (`npm audit`: 0 vulnerabilities in both lockfiles) |
| M1 CSV formula injection | **FIXED** |
| M7 Demo seeding in production | **FIXED** (a leftover host variable is now ignored; cleanup is a manual step) |
| M2 Private-network printing | **FIXED** by default; direct server printing remains available only behind explicit, restricted configuration |
| M5 Security headers and CSP | **PARTIALLY FIXED**: all headers and a CSP, but `script-src` keeps `'unsafe-inline'` |
| CI security scanning | **PARTIALLY FIXED**: workflow written and enforcing `npm audit`; Gitleaks, Semgrep and Trivy steps have never run on GitHub |
| Documentation | **FIXED** |

## What was executed, and what was not

Run in this environment, all passing:

- Root: `tsc --noEmit`, `next lint` (no warnings), `vitest` 361 tests in 44 files.
- API: `tsc --noEmit`, `vitest` 311 tests in 37 files (includes the new trust-proxy, seeding and print-policy tests, and the existing login, password-reset, invitation, tenant-isolation, device and print-agent tests).
- `next build` (production, Next 15.5.29, React 19.1), no errors.
- Browser tests on the demo build: 147 passed (includes handheld flows, CSV exports, and the new header and CSP test).
- Browser tests against the real API: 52 passed (includes sign-in, user invitation, handheld sync and offline queue, device enrolment, label printing through the file and agent paths, ledger CSV download, and the CSP test).
- `npm audit` in both lockfiles: 0 vulnerabilities. CycloneDX SBOM generated locally (130 production components in the web app).

**Not executed:** the new GitHub workflow (never run on GitHub); Semgrep (the sandbox blocks `semgrep.dev`, so no rule pack could be downloaded and no Semgrep result exists); Gitleaks and Trivy (downloaded binaries could not be run here; only their SHA-256 sums were computed); anything on real Vercel or Render; real printers, scanners or handhelds. "Verify printing" means the API tests and the e2e tests that use a simulated printer socket and the real print-agent program, not physical hardware.

---

## H1: Trusted proxy / IP spoofing: PARTIALLY FIXED

**Original vulnerability.** `TRUST_PROXY=1` was read as the boolean `true`. In Fastify that trusts every hop and uses the *leftmost* `X-Forwarded-For` entry, which the caller writes. Anyone able to reach the API (including the public Render address, bypassing Vercel) could send a different forged address on each request and never hit the per-address sign-in and request limits.

**Root cause.** `trustProxy: process.env.TRUST_PROXY === "1"` (`config.ts`), passed straight to Fastify (`app.ts`).

**Files changed.** `apps/api/src/config.ts` (`parseTrustProxy`), `apps/api/src/app.ts` (`toFastifyTrust`, admin-only `GET /diagnostics/client-ip`), `render.yaml`, `docs/OPERATIONS.md`; new `apps/api/test/trust-proxy.test.ts`.

**Implementation.**
- `TRUST_PROXY` is now: empty/`0`/`false` = trust nothing (the TCP peer is the address); a whole number N = trust N proxies counted from the server, so the client is the entry just beyond them; a comma list of IPs/CIDRs = trust only those proxies. `true`, `all`, `*`, hop counts over 10 and malformed lists fail at start-up.
- Installed Fastify (v5) deliberately fails closed on plain numbers, so a number is turned into an explicit rule (`i < N`).
- The existing value `1` therefore changes meaning from "trust everything" to "trust exactly one hop", which cannot be spoofed by writing extra header entries.
- **The hop count was not guessed.** The repository cannot show what Vercel and Render add to the header. Instead, an Admin-only endpoint `GET /api/diagnostics/client-ip` returns the address the server resolved, the forwarded chain and the raw header, so the right value can be measured after deploy (procedure in `docs/OPERATIONS.md`).

**Tests.** Parsing (valid and refused values); with no trusted proxy a forged header is ignored; with one trusted hop a forged leftmost entry is ignored and the proxy-appended entry is used; a caller that is not a listed proxy cannot make its header count; rotating forged addresses cannot escape the sign-in limit (requests 4–6 get 429) while a genuinely different caller keeps its own allowance; a test documents that the old "trust everything" mode let every request look new (limit never engaged). 7 tests, passing.

**Remaining risks.**
- With `1`, behind Vercel then Render, the resolved address is whatever the host's edge recorded, probably an infrastructure or Vercel address, so all users may share one bucket. That is safe against spoofing but coarse: the limit would then be shared, and per-account lockout (5 failures) still applies. This is the most likely outcome until the value is measured.
- A hop count is sound only if every request really arrives through the counted proxies. If the API stays directly reachable, a direct caller can still choose the entry that is read. Mitigation to consider: have the frontend proxy add a secret header the API checks; not done, because it needs a Vercel-side change and could not be tested here.

**Manual deployment steps.** Deploy; sign in as Admin; open `/api/diagnostics/client-ip` and follow `docs/OPERATIONS.md`; only change `TRUST_PROXY` after measuring. No variable has to change for this release (`1` stays and is now safe).

**Rollback.** Redeploy the previous commit (this restores the unsafe behaviour).

## H5: Frontend dependency vulnerabilities: FIXED

**Original vulnerability.** `npm audit` (root lockfile): `next` 15.5.28 (affected range <=15.5.28, GHSA-7qx7-33qx-rqx2 image-optimiser SVG bypass, GHSA-f3mh-rxg3-f5g2 HttpOnly cookie exposure on Edge runtime routes, GHSA-pc58-hwjq-p385 cross-client response injection) and `postcss` 8.4.31 nested inside Next (GHSA-qx2v-qp2m-jg93, GHSA-6g55-p6wh-862q, GHSA-fxqj-rqcc-2cmp, GHSA-r28c-9q8g-f849; fixed in 8.5.23+). The API lockfile had no findings.

**Root cause.** Next 15.5.28 itself, and Next pinning its own copy of PostCSS 8.4.31 (the in-range fix would have been Next 16, a major upgrade, which was not done).

**Files changed.** `package.json` (`next` ^15.5.29; `overrides: { next: { postcss: ^8.5.34 } }`), `package-lock.json`.

**Implementation.** Next 15.5.29 patches the Next advisories without leaving major version 15; an npm `overrides` entry makes Next use the already-installed PostCSS 8.5.34 instead of its pinned 8.4.31. `npm audit fix --force` was not used; React stays on 19.1.

**Tests.** `npm audit`: 0 vulnerabilities (root and `apps/api`); full builds and test suites above pass on the new versions.

**Remaining risks.** The PostCSS override is a supported npm mechanism but it is not what Next tested; the production build and all browser tests pass, so no breakage was observed. Remove the override once a Next release ships a patched PostCSS itself. I read advisory titles and ranges from `npm audit`; I did not independently read each advisory page.

**Manual deployment steps.** None beyond deploying (Vercel runs `npm ci`).

**Rollback.** Revert `package.json` and the lockfile.

## M1: CSV formula injection: FIXED

**Original vulnerability.** Exported cells starting with `=`, `+`, `-`, `@`, tab or carriage return could run as formulas in Excel or Sheets (product, customer, SKU, lot or reference names are user-controlled).

**Root cause.** Four exporters escaped quotes and commas only (`src/lib/csv.ts`, `invoiceCsv`, `recallCsv`, and the server `ledger.csv`).

**Files changed.** New `src/lib/csv-safe.ts`; `src/lib/csv.ts`, `src/lib/domain/billing.ts`, `src/lib/domain/trace.ts`, `apps/api/src/routes/reports.ts`; new `tests/unit/csv-safe.test.ts`.

**Implementation.** Text cells whose first significant character is `= + - @`, a fullwidth form of those, or a leading tab or carriage return get a leading apostrophe. "Significant" skips leading whitespace, control and invisible characters (including non-breaking space, zero-width characters and the byte-order mark). Real numbers (typed numbers, or text such as `-12.5`) are untouched so quantities and balances stay numeric. Quoting for commas, quotes and line breaks is unchanged.

**Tests.** 32 cases: 16 hostile values, 15 ordinary values left alone (names, numbers, `O'Brien`, `100% cotton`, `a=b`, emails, Unicode), numbers, quoting; a table export of product, customer and warehouse names parsed back with the existing CSV parser; invoice and recall exports. All pass, as do the existing CSV and billing tests and the browser CSV downloads.

**Remaining risks.** The apostrophe is visible text if a file is re-imported: the product importer keeps it rather than stripping it (stripping would also remove an apostrophe a person typed). A phone number like `+39 …` exports as `'+39 …`. Excel's older DDE-style inputs not starting with those characters (for example a leading `|`) are not covered. The `ledger.csv` and table exports were tested through code and the browser download; opening them in a real spreadsheet was not done.

**Manual deployment steps.** None. **Rollback.** Revert the commit.

## M7: Production demo seeding: FIXED

**Original vulnerability.** On an empty database, `SEED_DEMO_PASSWORD` created a demo company with users of every role (including Admin) sharing that password, `SEED_ADMIN_EMAIL` created another Admin, and `SEED_BIG` loaded demo data, even with `NODE_ENV=production`; `render.yaml` advertised these variables.

**Root cause.** `server.ts` seeded whenever the variables existed, with no production check.

**Files changed.** New `apps/api/src/startup-seed.ts`; `apps/api/src/server.ts`; `render.yaml`; `docs/OPERATIONS.md`; new `apps/api/test/startup-seed.test.ts`.

**Implementation.** In production, none of the three variables does anything unless `ALLOW_PRODUCTION_DEMO_SEED` equals the exact phrase `I_UNDERSTAND_THIS_CREATES_DEMO_ACCOUNTS`; otherwise a warning (never the password) is logged and nothing is created. With the override, the 12-character minimum is still required and a warning is logged. Outside production, behaviour is unchanged (and it still seeds only an empty database). `render.yaml` no longer lists the variables.

**Tests.** Policy table (production blocked for each variable; wrong or partial override phrases do not unlock; exact phrase unlocks; development/test unchanged; weak password refused); start-up with a real database proves in production no tenant is created, no seeder is called, and the password does not appear in the output; outside production seeding happens once and only into an empty database. 8 tests, passing.

**Remaining risks.** Existing production data is not touched: if a demo company was already created earlier it remains, with the password that was used. If this deployment has a live demo company with a known password, **change or deactivate those accounts** (manual, and I did not look at production). The override exists by design.

**Manual deployment steps.** On Render, delete `SEED_DEMO_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_BIG` (they are now ignored and produce a start-up warning). **Rollback.** Revert the commit.

## M2: Private-network printing: FIXED by default

**Original vulnerability.** For a printer without a print agent, `POST /devices/:id/print` made the server open a raw TCP connection to the printer's stored private address. On a cloud host a `10.x/172.16-31.x/192.168.x` address is the host's own internal network, so an Admin (or anyone who got Admin access) could make the server send arbitrary bytes to internal services.

**Root cause.** Direct server printing was always on; the address check accepted `010.1.1.1`-style strings that some resolvers read as octal (a public address), and any port.

**Files changed.** New `apps/api/src/net-policy.ts`; `apps/api/src/routes/devices.ts`, `apps/api/src/app.ts`; `tools/print-agent/agent.mjs`; new `apps/api/test/print-policy.test.ts`; docs.

**Architecture finding.** Direct server-side TCP printing is not required: the print agent (`tools/print-agent`, outgoing connections only, enrolled and keyed) already covers customer-premises printing, and the downloaded `.zpl` and Zebra Browser Print paths need no server connection.

**Implementation.**
- Production default: the server does not print directly; a printer without an agent returns `409 server_printing_disabled` with a message pointing to the agent. Development and test are unchanged.
- Opt-in (`ALLOW_SERVER_PRINTING=1`) in production also requires `SERVER_PRINTER_CIDRS` (an IPv4 range no wider than /8); printer ports are limited to `SERVER_PRINTER_PORTS` (default 9100, 6101).
- Addresses must be canonical dotted-decimal RFC 1918 IPv4 literals: host names, IPv6, octal/hex/short forms, leading zeros, loopback, link-local (cloud metadata 169.254.169.254), CGNAT, multicast and public ranges are refused when a printer is registered, moved, or printed to, and again inside the connection function. Because there are no host names, there is no DNS resolution to rebind. The path is raw TCP, so there are no redirects.
- The agent uses the same address rule and refuses ports other than 9100/6101 (`PRINT_AGENT_PORTS`), so a compromised server cannot aim the agent at other LAN services.

**Tests.** 29 refused addresses including metadata, loopback, octal/hex/IPv6/names/whitespace; the connection function refuses them without any lookup; policy defaults and misconfiguration (production switch alone, `true`, `/0`, too-wide ranges); host, port and network checks; routes: production server printing blocked with nothing sent, printer behind an agent still queues in production, forbidden addresses refused on create and update, and with the switch on only the listed network and ports connect. 17 new tests, passing, plus the existing device and agent tests and the e2e print tests.

**Remaining risks.** Printers created earlier without an agent will stop printing from the server in production until an agent is registered (intended). The agent is still able to reach any private address on its own network on the permitted ports. When the opt-in is used, the server can reach whatever is in the configured range. Physical printers were not tested.

**Manual deployment steps.** Install and register a print agent in each warehouse that prints from the cloud server, and assign each printer to it. **Rollback.** Revert the commit, or as an exception set `ALLOW_SERVER_PRINTING=1` with `SERVER_PRINTER_CIDRS`.

## M5: Security headers and CSP: PARTIALLY FIXED

**Original vulnerability.** No `Content-Security-Policy`, HSTS, `X-Frame-Options`, `Permissions-Policy` or `Referrer-Policy` from the frontend (`next.config.ts`).

**Inspection before defining the policy.** No external scripts, fonts (Geist is bundled) or images; API traffic is same-origin `/api` (including the live-update stream); a same-origin service worker; images from `data:` and `blob:` (camera frames, label preview, which escapes its text); Zebra Browser Print on `localhost`; camera (barcode) and microphone (voice) and wake lock/fullscreen are used; no frames or plugins.

**Files changed.** `next.config.ts`; new `e2e/security-headers.spec.ts`, `e2e-api/security-headers.spec.ts`; docs.

**Implementation.** On every path: `Content-Security-Policy` (`default-src 'self'`; `script-src 'self' 'unsafe-inline'`, plus `'unsafe-eval'` only in development; `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob:`; `font-src 'self' data:`; `connect-src 'self'` plus `localhost`/`127.0.0.1` for Zebra Browser Print and any origins in build variable `CSP_EXTRA_CONNECT_SRC`; `worker-src 'self' blob:`; `media-src`; `manifest-src`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`), `Strict-Transport-Security` (2 years, includeSubDomains, no preload), `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera and microphone for the app only; geolocation, payment, USB, Bluetooth, serial, HID off), `Cross-Origin-Opener-Policy: same-origin`.

**Tests.** Header presence on login, dashboard, handheld, service worker and manifest; both browser suites load 12 and 9 main screens (dashboard, inventory, orders, picking, shipping, ledger, planning, settings, reports, billing, users, handheld) under the production build and record every `securitypolicyviolation`: zero. A control proves the detector works and that a request to a foreign origin is blocked. Whole suites pass (147 + 52).

**Remaining risks.**
- **`script-src 'unsafe-inline'` remains.** Next's static pages carry inline bootstrap scripts, and a per-request nonce would force all pages to render dynamically (an architectural decision, so I did not make it). The policy therefore limits where data can go and what can load, but does not stop an injected inline script from running. No injection point was found in the review, but that is not proof.
- A print agent on a fixed LAN address needs `CSP_EXTRA_CONNECT_SRC` at build time or the browser will block it.
- Not tested: the real Vercel deployment (Vercel may add its own headers), Safari/Firefox, or real devices. The test browser is Chromium. Voice recognition and the camera depend on the browser and were tested only as far as the existing simulated flows.
- The API (Fastify) has its own headers, unchanged here.

**Manual deployment steps.** Deploy the frontend; open the site, the handheld page and a print test, and watch the browser console for `Content Security Policy` messages. **Rollback.** Revert `next.config.ts`; to diagnose, change the header name to `Content-Security-Policy-Report-Only` first.

## CI security scanning: PARTIALLY FIXED

**Existing workflows inspected:** only `api.yml` (typecheck, API tests, browser tests). Its two actions are now pinned to commit SHAs at their current major versions (v4.3.1, v4.4.0; no behaviour change). No workflow ran `npm audit` or any scanner.

**Added:** `.github/workflows/security.yml` and `security/scans/README.md`, `security/scans/remediation-tracking.md`. Triggers: push and pull request to `main`, weekly, manual. Permissions are `contents: read`; no secrets are used; fork pull requests are safe. Jobs: npm audit (both lockfiles; enforced at HIGH for production dependencies), CycloneDX SBOMs (artifact), Gitleaks over the full history (redacted), Semgrep, Trivy (vulnerabilities, secrets, misconfiguration, HIGH and CRITICAL with a fix). Gitleaks, Semgrep and Trivy report only until the repository variable `SECURITY_ENFORCE` is set to `true`. Reports are private artifacts; nothing is sent to an outside service or published, and no SARIF goes to the Security tab. Actions are SHA-pinned (checkout 7.0.1, setup-node 7.2.0, upload-artifact 7.0.2); Gitleaks 8.30.1 and Trivy 0.77.0 are release binaries checked against pinned SHA-256 sums (Gitleaks' marketplace action needs a paid licence for organisations; Trivy's action was avoided to keep the pipeline small).

**Tests.** YAML parsed; `npm audit` and the CycloneDX command run locally. **The workflow has not run on GitHub**, and Semgrep, Gitleaks and Trivy have produced no results anywhere yet: expect to adjust rule packs, exclusions or suppressions after the first run. Action SHAs and release checksums came from the public repositories at the time of writing; re-check them when upgrading.

**Manual steps.** Run the workflow once (Actions → security → Run workflow), triage the artifacts into `remediation-tracking.md`, then set `SECURITY_ENFORCE=true`. **Rollback.** Delete `security.yml`.

## Documentation: FIXED

`README.md`: removed "no backend yet" and "roles are not security"; added a Security overview (Next.js frontend, Fastify API, PostgreSQL, authentication, RBAC, tenant isolation, security tests, handheld devices, print-agent architecture) with no infrastructure addresses, hostnames or secrets; corrected the printing description. `docs/OPERATIONS.md` (Italian): new variables, how to measure `TRUST_PROXY`, demo data, printing, CSP, rollback.

## Decisions and actions waiting for you

1. **Production configuration (not changed by me):** delete `SEED_*` from Render; keep `TRUST_PROXY=1` until measured with `/api/diagnostics/client-ip`; register print agents for any warehouse printing from the cloud.
2. **Architectural:** removing `'unsafe-inline'` from `script-src` (nonces → dynamic rendering of all pages), and a shared-secret header between the frontend proxy and the API for exact client addresses.
3. **Demo data:** check whether a live demo company with the old `SEED_DEMO_PASSWORD` exists on the production database, and rotate or deactivate it.
4. Review `security.yml` before merging; its first run is its first real test.
