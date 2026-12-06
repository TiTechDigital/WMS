# Stokka WMS: security audit pack

Prepared for an independent security assessment. Written by the engineering team (with AI assistance); it states what exists, how to check it, and where the known limits are. **Nothing in here is an independent verification: that is what we are asking you for.** Fields marked **[OWNER TO CONFIRM]** are facts only the product owner can state.

## 1. What we are asking for
A grey-box assessment (you get this pack and read access to the source repository) of the web app, the API and tenant isolation, against the **production deployment**, using two dedicated test companies (`audit-a`, `audit-b`). At the time of writing there are no paying customers and no customer data in the system; the only other company is demo data. Rules in section 5 apply. Suggested priorities:
1. **Tenant isolation:** can a signed-in user of company A read or change company B's data, by any route, parameter, header, WebSocket/SSE stream or file download?
2. **Authorization:** can a lower role (Viewer, Operator, Supervisor, Manager) do or see what a higher role may (users, settings, costs and prices, approvals, device policy)? Roles: Viewer < Operator < Supervisor < Manager < Admin; screens and permissions are in `src/lib/domain/permissions.ts` and `modules.ts`, enforced on the server.
3. **Authentication and sessions:** password sign-in, TOTP two-step for Admins, recovery codes, device-bound handheld sessions, idle timeout, password reset, rate limiting and lockout.
4. **Audit trail integrity** and **backup/restore** claims below.
5. Input handling (injection, XSS, CSV injection, file upload and download), the API proxy/edge-secret design, and the print/automation integrations.

Out of scope: denial-of-service and load testing, social engineering, the hosting providers' own platforms (Vercel, Render, Neon, Cloudflare, GitHub), physical devices.

## 2. System overview
| Part | Technology | Where |
|---|---|---|
| Web app | Next.js 15 (React), TypeScript | Vercel |
| API | Fastify 5 (Node, `apps/api`), run with `tsx` | Render |
| Database | PostgreSQL (Neon) | Neon |
| Backups | `pg_dump` + `age` encryption, S3-compatible bucket | GitHub Actions to Cloudflare R2 |

The browser only talks to the web app. Requests under `/api/*` are passed by Next middleware (`src/middleware.ts`) to the API, which strips any client-supplied forwarding headers and adds a shared edge secret (`security/phase-2/api-proxy-security.md`). Sessions are an HttpOnly cookie. Handhelds are bound to enrolled devices. Print agents and automation endpoints use their own keys.

Multi-tenant: every business table carries `tenant_id`. Companies share one database.

## 3. Controls and where to look
| Area | Control | Code / evidence |
|---|---|---|
| Tenant isolation | PostgreSQL row-level security. The app connects as `wms_app` (not owner, no BYPASSRLS, no TRUNCATE/TRIGGER/REFERENCES); policy `tenant_id = app_tenant()` on every tenant table; the company is set per request, transaction-local. Pre-login lookups are narrow `SECURITY DEFINER` functions. | `apps/api/migrations/034_rls.sql`, `apps/api/src/db.ts`, `security/phase-2/tenant-isolation.md`, `apps/api/test/rls.test.ts` |
| Authorization | Permission checks on the server for every route (`requirePermission`); screens are a convenience only. Costs and prices are removed from responses for roles below Supervisor. | `apps/api/src/plugins/auth.ts`, `src/lib/domain/permissions.ts`, `apps/api/test/money-visibility.test.ts`, `security-regression.test.ts` |
| Authentication | scrypt-hashed passwords; uniform failure message; progressive delay; 5-failure pause; idle timeout (default 120 min); password reset tokens hashed | `apps/api/src/routes/auth.ts`, `login-delay.ts`, `security/phase-2/authentication.md` |
| Two-step sign-in | TOTP (RFC 6238) for Admins, secrets AES-256-GCM encrypted, single-use hashed recovery codes, replay protection, lockout, step-up for sensitive actions | `apps/api/src/routes/mfa.ts`, `src/auth/totp.ts`, `secret-box.ts`, `apps/api/test/mfa.test.ts` |
| Device security | Handheld sessions bound to an enrolled device; revoking a device ends its sessions | `security/phase-2/device-security.md`, `apps/api/test/device-sessions.test.ts` |
| Audit trail | Append-only privileges and triggers; asynchronous hash-chained seals per company; admin "Audit trail check" button; daily external anchor of the head hash | `security/phase-2/audit-integrity.md`, `apps/api/src/services/audit-seal.ts`, `apps/api/scripts/audit-anchor.sh`, `.github/workflows/audit-anchor.yml`, tests `audit-integrity.test.ts`, `audit-anchor.test.ts` |
| Backups | Daily encrypted dump with a read-only role, off-site bucket, monthly automated restore into a scratch database with integrity checks | `security/phase-2/backup-recovery.md`, `.github/workflows/backup.yml`, `backup-verify.yml` |
| Supply chain | `npm audit` (0 high/critical in production dependencies in both lockfiles), SBOM, secret scanning and static analysis in CI, Dependabot | `.github/workflows/security.yml`, `security/phase-2/dependency-security.md` |
| Web hardening | CSP and security headers (zero violations in browser tests), CSV-injection-safe exports, download sandbox headers, print and upload restrictions | `next.config.ts`, `security/phase-2/csv-security.md`, `printing-security.md` |

## 4. Deployment state **[OWNER TO CONFIRM before sending]**
- [x] Production API runs as `wms_app` with `MIGRATION_DATABASE_URL` set to the owner URL (done during RLS rollout; confirmed working).
- [ ] Two-step sign-in is enabled (`MFA_ENABLED=1`) and every Admin has enrolled.
- [x] The edge secret is set on Vercel (`EDGE_SECRET`) and Render (`EDGE_SECRETS`) and `EDGE_ENFORCE=1` is on. Checked by the owner: a direct request to the API host returns `403 edge_required`; sign-in with two-step code and normal use through the web app work. `TRUST_PROXY` has not yet been removed.
- [x] Backups: the daily run and the restore verification have each completed successfully in GitHub Actions (reported green by the owner; link the runs when sending).
- [x] The audit-anchor and security workflows have been run in GitHub Actions and finished green (reported by the owner; link the runs when sending).
- [ ] Two-factor login on GitHub, Vercel, Render, Neon and Cloudflare for everyone with access.
- [x] The two test companies and their accounts were created in production (reported by the owner).

## 5. Test environment, accounts and rules of engagement
- Target: the production web app **https://wms.titechdigital.it**. The API host answers only to the web app (`edge_required` on direct calls), so test through the web app's `/api` path.
- Two test companies, `audit-a` and `audit-b`, each with one user per role (Viewer, Operator, Supervisor, Manager, Admin), a warehouse, a product and two locations. Sign-in needs the company slug, email and password. Credentials are delivered over a secure channel, not by email and not in this document.
- Admin accounts of the test companies do not have two-step sign-in enabled by default; the testers may enrol them to exercise that flow. Company-wide policy requiring it is off.
- Rules: no denial-of-service, load or stress testing; no social engineering; do not attempt to use any account other than the issued ones, and do not read, copy or change data of companies other than `audit-a` and `audit-b`. Proving that access to another company is possible (for example a single request and response) is a finding and is welcome; bulk extraction is not.
- Sign-in protections (rate limit, account pause) will trigger during testing. Tell us the source IP addresses you test from and the time window, so we can recognise your traffic.
- Stop and report immediately if you can reach data outside the test companies. Contact: info@titechdigital.it.
- After the audit the test accounts are deactivated.

## 6. Known limits (we list these so you do not have to find them)
1. **Row-level security is not FORCEd.** The table owner bypasses it. Production keeps the owner URL out of the runtime environment (only used for migrations).
2. **Audit trail:** a full consistent rewrite of rows and seals by someone holding owner credentials is not detectable from inside the database. The daily external anchor detects removal or change of anything sealed before the previous anchor; rows written since the last anchor are not covered. The ledger and serial events are append-only by privilege and triggers but are not hash-sealed.
3. **Two-step sign-in covers Admins only.** The `MFA_ENABLED` flag can be switched off by anyone with environment access (that is the rollback path). Enrolled users are not always challenged if the flag is off. Losing both the phone and the recovery codes requires database-level reset when no other Admin exists.
4. **Login protections are per API instance and per address/account;** they do not stop distributed guessing across many addresses.
5. **Not independently tested:** the edge-secret behaviour on Vercel (relies on Vercel overwriting client-IP headers), long-lived streaming through the proxy, behaviour of the database role under Neon's pooler beyond what runs in production today, real printers and handhelds.
6. **Restore time (RTO) has not been measured;** the monthly drill proves restorability, not speed.
7. **Two unexplained test failures** were seen once each in the API suite during development (one in device sessions, one in AI tools); each passed on re-run and neither recurred in six consecutive full runs (46 files, 401 tests each). Cause not identified.
8. Roles are coarse (five fixed roles plus per-person screen visibility). Fine-grained permissions are not supported.

## 7. How to check our claims quickly
```bash
# API tests (PostgreSQL required; creates the restricted role)
cd apps/api && npx vitest run
# Web unit tests
npx vitest run
# Isolation and privileges
apps/api/test/rls.test.ts       # two companies, destructive statements refused
apps/api/test/audit-integrity.test.ts   # tamper tests: edit, delete, forge, remove seals
apps/api/test/security-regression.test.ts   # cookies, headers, anonymous refusal, least privilege
# Dependency state
npm audit --omit=dev            # root and apps/api: 0 vulnerabilities at the time of writing
```
Latest results are in `security/phase-2/test-evidence.md` and the CI runs in GitHub Actions.

## 8. Contacts and disclosure
Security contact: **info@titechdigital.it**. Please send findings privately; we will acknowledge within 2 business days and agree a fix and re-test window.
