# Authentication and MFA (H4)

**Status:** MFA TESTED (API integration tests + unit tests; no browser e2e, not verified in staging/production). Session idle timeout, generic errors, progressive login delays: NOT STARTED (Stage 12).

## Finding and original risk
Admins sign in with a password only. A phished or reused Admin password gives full control of users, permissions, devices and AI settings.

## Solution (behind the feature flag `MFA_ENABLED=1`; off = completely inert, which is also the rollback)
* **TOTP, RFC 4226/6238** (`src/auth/totp.ts`): HMAC-SHA1, 6 digits, 30 s step, ±1 step drift. Verified against the RFC 4226 vectors and the RFC 6238 vector at T=59.
* **Secrets encrypted at rest** (`src/auth/secret-box.ts`): AES-256-GCM, key `MFA_ENCRYPTION_KEY` (32 bytes hex/base64) from the environment, never in the repository or database. Ciphertext carries a key fingerprint; `MFA_ENCRYPTION_KEY_PREVIOUS` (comma separated) keeps old rows readable during rotation. Without a key, MFA reports itself unavailable.
* **Recovery codes:** 10 per enrolment, shown once, stored as SHA-256 hashes, single use (atomic `UPDATE ... WHERE used_at IS NULL`), regenerable with a current code.
* **Replay protection:** `user_mfa.last_counter` stores the highest accepted step; the update is conditional (`last_counter < step`), so a code works once even across sessions and concurrent requests.
* **Rate limiting:** per person, 5 wrong codes lock the second step for 5 minutes (429 `mfa_locked`), counted for codes and recovery codes; each failure is audited (`mfa.failed`).
* **Session state:** `sessions.mfa_verified_at`. After a password sign-in by a person with MFA, the session exists but every route except `/auth/*` and `/health` returns 403 `mfa_required` until `/auth/mfa/verify` succeeds. The login response carries `mfaRequired`.
* **Step-up:** `requireStepUp` (code proved within `MFA_STEP_UP_MINUTES`, default 15) on: create/edit users, device create and re-enrolment, device policy, AI settings, MFA policy, MFA reset. 403 `mfa_step_up_required` otherwise. A person without MFA is not asked (compatible with existing Admins).
* **Enrol / remove:** `POST /auth/mfa/enroll` (Admin only; secret + otpauth URI), `/confirm` (activates, returns recovery codes), `/verify`, `/disable` (needs a current code), `/recovery-codes`. `PUT /auth/mfa/policy` makes MFA mandatory for Admins in a company (refused for an Admin who has not enrolled; an unenrolled Admin is then limited to `/auth/*` to enrol).
* **Admin reset:** `POST /users/:id/mfa-reset` by another Admin with fresh step-up; removes the factor, ends the person's sessions, audits `mfa.reset_by_admin` with actor and target. Not allowed on oneself.
* **Not affected:** handheld device keys, print-agent keys, customer-portal logins (separate credentials; only Admins can enrol).
* **UI:** Settings → Security card (set up with key + code, recovery codes, confirm, remove); login asks for the code after a correct password when needed. English/Italian/Albanian strings added.

## Files changed
`migrations/033_mfa.sql`, `src/auth/totp.ts`, `src/auth/secret-box.ts`, `src/routes/mfa.ts`, `src/routes/auth.ts`, `src/routes/users.ts`, `src/routes/devices.ts`, `src/routes/ai.ts`, `src/plugins/auth.ts`, `src/auth/sessions.ts`, `src/config.ts`, `src/app.ts`; frontend `src/lib/api-client.ts`, `src/store/auth.tsx`, `login-view.tsx`, `two-step-card.tsx`, `settings-view.tsx`, i18n.

## Tests performed
`apps/api/test/mfa.test.ts` (20 tests): RFC vectors, drift/replay, base32, encryption/tamper/rotation, flag-off inertness, encrypted storage and hashed recovery codes, wrong confirmation, Admin-only, pending session limited to `/auth/*`, replay across sessions, lockout, recovery code single use, step-up on users/device-policy/AI/devices and expiry, compatibility for Admins without MFA, company policy and enrol-first guard, audited Admin reset, removal needs a code, agent enrolment unaffected.
Results: API vitest 40 files / 359 passed; root vitest 45 files / 366 passed; both `tsc` and eslint clean.

## Limitations
* No browser e2e for the login code step or the Settings card (they compile and lint; the flow is covered at API level only).
* Flag off disables the second factor for already-enrolled people. That is deliberate for rollback, but means the flag is a control that an operator with environment access can switch off.
* Time source is the API server clock; a badly drifting server rejects codes.
* Recovery by lost phone depends on another Admin (or recovery codes). A sole Admin who loses both needs database-level intervention.
* The login flow creates a limited session before the code is given; it can do nothing but `/auth/*`.
* SHA-1 is the algorithm authenticator apps universally support; it is used inside HMAC, which is not affected by SHA-1 collision attacks.
* The existing step-up list is the one agreed in the brief; other sensitive routes (e.g. integrations, billing rates) are not gated.

## Deployment
1. Generate a key: `openssl rand -hex 32`; store it as `MFA_ENCRYPTION_KEY` on Render (secret, never committed). Record it in the key-recovery procedure: losing it makes enrolled secrets unreadable (people must be reset).
2. Apply migration 033 (additive).
3. Set `MFA_ENABLED=1`. Admins enrol in Settings → Security. Only then consider the company policy.

## Rollback
Set `MFA_ENABLED=0` (or unset): MFA is inert, all sign-ins work as before. Tables can stay. Optional cleanup: drop `user_mfa`, `mfa_recovery_codes`, `sessions.mfa_verified_at`, `tenants.mfa_required_for_admins`.
