-- Sign-in for the Stokka MCP connector (OAuth 2.0 authorization code + PKCE). Off unless MCP_ENABLED=1.
-- An access token is an ordinary session (sessions row) marked with the client that holds it, so every existing control applies unchanged:
-- expiry, idle timeout, revocation when a person is switched off or changes role, the second-factor state, tenant scoping.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS oauth_client_id text;
CREATE INDEX IF NOT EXISTS sessions_oauth_client_idx ON sessions(user_id, oauth_client_id) WHERE oauth_client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS oauth_clients (
  client_id     text PRIMARY KEY,
  client_name   text NOT NULL CHECK (char_length(client_name) BETWEEN 1 AND 80),
  redirect_uris text[] NOT NULL CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10),
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS oauth_codes (
  code_hash       text PRIMARY KEY,
  client_id       text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri    text NOT NULL,
  code_challenge  text NOT NULL,
  mfa_verified_at timestamptz,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz
);
CREATE TABLE IF NOT EXISTS oauth_refresh (
  token_hash      text PRIMARY KEY,
  family          uuid NOT NULL,
  client_id       text NOT NULL REFERENCES oauth_clients(client_id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mfa_verified_at timestamptz,
  expires_at      timestamptz NOT NULL,
  used_at         timestamptz
);
CREATE INDEX IF NOT EXISTS oauth_refresh_family_idx ON oauth_refresh(family);

-- Nobody reads these tables directly: only the narrow functions below do, like the other sign-in lookups.
ALTER TABLE oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_codes   ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_refresh ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY no_direct_access ON oauth_clients USING (false) WITH CHECK (false);
  CREATE POLICY no_direct_access ON oauth_codes   USING (false) WITH CHECK (false);
  CREATE POLICY no_direct_access ON oauth_refresh USING (false) WITH CHECK (false);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE OR REPLACE FUNCTION oauth_client_add(p_id text, p_name text, p_uris text[]) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ INSERT INTO oauth_clients(client_id, client_name, redirect_uris) VALUES (p_id, p_name, p_uris) $$;

CREATE OR REPLACE FUNCTION oauth_client_get(p_id text) RETURNS TABLE (client_id text, client_name text, redirect_uris text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = p_id $$;

CREATE OR REPLACE FUNCTION oauth_code_add(p_hash text, p_client text, p_user uuid, p_uri text, p_challenge text, p_mfa timestamptz, p_ttl_seconds int) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO oauth_codes(code_hash, client_id, user_id, redirect_uri, code_challenge, mfa_verified_at, expires_at)
  VALUES (p_hash, p_client, p_user, p_uri, p_challenge, p_mfa, now() + make_interval(secs => p_ttl_seconds))
$$;

-- A code works once. A second use of the same code (a replay) returns nothing.
CREATE OR REPLACE FUNCTION oauth_code_take(p_hash text)
RETURNS TABLE (client_id text, user_id uuid, tenant_id uuid, redirect_uri text, code_challenge text, mfa_verified_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE oauth_codes c SET used_at = now()
   FROM users u
   WHERE c.code_hash = p_hash AND c.used_at IS NULL AND c.expires_at > now() AND u.id = c.user_id AND u.active
  RETURNING c.client_id, c.user_id, u.tenant_id, c.redirect_uri, c.code_challenge, c.mfa_verified_at
$$;

CREATE OR REPLACE FUNCTION oauth_refresh_add(p_hash text, p_family uuid, p_client text, p_user uuid, p_mfa timestamptz, p_ttl_days int) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  INSERT INTO oauth_refresh(token_hash, family, client_id, user_id, mfa_verified_at, expires_at)
  VALUES (p_hash, p_family, p_client, p_user, p_mfa, now() + make_interval(days => p_ttl_days))
$$;

-- Refresh tokens rotate: each works once. Presenting one that was already used means it leaked: the whole family and the sessions it opened are ended.
CREATE OR REPLACE FUNCTION oauth_refresh_take(p_hash text, p_client text)
RETURNS TABLE (family uuid, user_id uuid, tenant_id uuid, mfa_verified_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
DECLARE r oauth_refresh%ROWTYPE;
BEGIN
  SELECT * INTO r FROM oauth_refresh WHERE token_hash = p_hash AND client_id = p_client FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF r.used_at IS NOT NULL THEN
    DELETE FROM oauth_refresh WHERE family = r.family;
    DELETE FROM sessions WHERE user_id = r.user_id AND oauth_client_id = p_client;
    RETURN;
  END IF;
  IF r.expires_at <= now() THEN RETURN; END IF;
  UPDATE oauth_refresh SET used_at = now() WHERE token_hash = p_hash;
  RETURN QUERY SELECT r.family, r.user_id, u.tenant_id, r.mfa_verified_at FROM users u WHERE u.id = r.user_id AND u.active;
END $$;

-- Revokes the refresh token's whole family and the connector's sessions for that person.
CREATE OR REPLACE FUNCTION oauth_refresh_revoke(p_hash text, p_client text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE r oauth_refresh%ROWTYPE;
BEGIN
  SELECT * INTO r FROM oauth_refresh WHERE token_hash = p_hash AND client_id = p_client;
  IF FOUND THEN
    DELETE FROM oauth_refresh WHERE family = r.family;
    DELETE FROM sessions WHERE user_id = r.user_id AND oauth_client_id = p_client;
  END IF;
END $$;

-- Housekeeping, called now and then by the app.
CREATE OR REPLACE FUNCTION oauth_cleanup() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  DELETE FROM oauth_codes WHERE expires_at < now() - interval '1 day';
  DELETE FROM oauth_refresh WHERE expires_at < now() - interval '1 day';
$$;

REVOKE ALL ON FUNCTION oauth_client_add(text, text, text[]), oauth_client_get(text), oauth_code_add(text, text, uuid, text, text, timestamptz, int), oauth_code_take(text),
  oauth_refresh_add(text, uuid, text, uuid, timestamptz, int), oauth_refresh_take(text, text), oauth_refresh_revoke(text, text), oauth_cleanup() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION oauth_client_add(text, text, text[]), oauth_client_get(text), oauth_code_add(text, text, uuid, text, text, timestamptz, int), oauth_code_take(text),
      oauth_refresh_add(text, uuid, text, uuid, timestamptz, int), oauth_refresh_take(text, text), oauth_refresh_revoke(text, text), oauth_cleanup() TO wms_app;
  END IF;
END $$;
