# Authentication and MFA (H4) and hardening: NOT STARTED

**Status:** MFA NOT STARTED. Session idle timeout, generic errors, progressive login delays: NOT STARTED.

**Existing controls (inspected earlier, unchanged):** scrypt password hashing; httpOnly session cookies storing only a hash; account lock after 5 failures; per-address sign-in throttle; single-use expiring reset and invitation links.

**Planned design for approval** (TOTP, RFC 6238, behind a feature flag): AES-256-GCM encryption of secrets with a key from an environment variable (`MFA_ENCRYPTION_KEY`, never in the repository; key rotation by key id); single-use recovery codes stored as hashes; last-used time step stored for replay protection; dedicated rate limit on verification; `sessions.mfa_verified_at`; step-up (`requireRecentMfa`) on user/permission management, security settings, device enrolment and AI enablement; audited Admin reset of another person's MFA by a different Admin. Handheld device keys and print-agent keys are separate credentials and are not affected. New migration required (`user_mfa`, `mfa_recovery_codes`, `sessions.mfa_verified_at`).

**Tests performed:** none yet.
