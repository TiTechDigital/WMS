-- TOTP multi-factor authentication (feature-flagged in the application: MFA_ENABLED=1).
CREATE TABLE user_mfa (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc    text NOT NULL,                 -- AES-256-GCM, key from the environment; never stored in clear
  enabled_at    timestamptz,                   -- NULL while enrolment is not yet confirmed
  last_counter  bigint NOT NULL DEFAULT 0,     -- highest accepted 30-second step: a code is never accepted twice
  failed_count  int NOT NULL DEFAULT 0,
  locked_until  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mfa_recovery_codes (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at   timestamptz,
  UNIQUE (user_id, code_hash)
);
ALTER TABLE sessions ADD COLUMN mfa_verified_at timestamptz;
-- Opt-in per company: every Admin must enrol before doing anything else.
ALTER TABLE tenants ADD COLUMN mfa_required_for_admins boolean NOT NULL DEFAULT false;
