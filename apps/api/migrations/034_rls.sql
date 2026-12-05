-- Tenant isolation in the database (row-level security).
--
-- Model: the migration/owner role owns every table and is NOT subject to RLS (FORCE is deliberately not used, so migrations, seeding
-- and backups keep working). The application connects as a separate runtime role (wms_app) that owns nothing, has no BYPASSRLS and
-- no SUPERUSER. Every statement it runs sees only rows whose tenant_id equals the transaction-local setting app.tenant_id. With no
-- setting, no row is visible and none can be written: the policies fail closed.
--
-- Until the application is switched to the runtime role, nothing changes for it: the owner is exempt.

CREATE OR REPLACE FUNCTION app_tenant() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

-- Pre-authentication lookups. Before the request has a tenant the runtime role cannot read users or sessions, so these narrow
-- SECURITY DEFINER functions answer exactly one question each. Each returns at most one row.
CREATE OR REPLACE FUNCTION auth_session_user(p_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, email text, name text, role text, extra_modules text[], hidden_modules text[], portal_customer text,
               session_id uuid, device_id uuid, mfa_verified_at timestamptz, mfa_enabled boolean, mfa_required_for_admins boolean, site_ids uuid[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.tenant_id, u.email, u.name, u.role::text, u.extra_modules, u.hidden_modules, u.portal_customer,
         s.id, s.device_id, s.mfa_verified_at, (m.enabled_at IS NOT NULL), t.mfa_required_for_admins,
         COALESCE(array_agg(us.site_id) FILTER (WHERE us.site_id IS NOT NULL), '{}')
    FROM sessions s JOIN users u ON u.id = s.user_id JOIN tenants t ON t.id = u.tenant_id
    LEFT JOIN user_mfa m ON m.user_id = u.id LEFT JOIN user_sites us ON us.user_id = u.id
   WHERE s.token_hash = p_hash AND s.expires_at > now() AND u.active
   GROUP BY u.id, s.id, m.enabled_at, t.mfa_required_for_admins
$$;

CREATE OR REPLACE FUNCTION auth_login_user(p_slug text, p_email text)
RETURNS TABLE (id uuid, tenant_id uuid, name text, email text, password_hash text, active boolean, failed_logins int, locked_until timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.tenant_id, u.name, u.email, u.password_hash, u.active, u.failed_logins, u.locked_until
    FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.slug = p_slug AND u.email = p_email
$$;

CREATE OR REPLACE FUNCTION auth_agent(p_id uuid)
RETURNS TABLE (id uuid, tenant_id uuid, active boolean, token_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT d.id, d.tenant_id, d.active, d.token_hash FROM devices d WHERE d.id = p_id AND d.kind = 'agent'
$$;

CREATE OR REPLACE FUNCTION auth_agent_enroll(p_code_hash text, p_token_hash text)
RETURNS TABLE (id uuid, name text)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE devices SET token_hash = p_token_hash, enrolled_at = now(), last_seen_at = now(), enrollment_code_hash = NULL, enrollment_expires_at = NULL
   WHERE kind = 'agent' AND enrollment_code_hash = p_code_hash AND enrollment_expires_at > now() AND active RETURNING devices.id, devices.name
$$;

-- A reset link names a person, not a company; this resolves the link to its user (and company) so the request can enter that company.
CREATE OR REPLACE FUNCTION auth_reset_user(p_hash text)
RETURNS TABLE (user_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.user_id, u.tenant_id FROM password_resets r JOIN users u ON u.id = r.user_id
   WHERE r.token_hash = p_hash AND r.used_at IS NULL AND r.expires_at > now()
$$;

-- Background jobs that serve every company (automation sender, snapshot worker) list the companies, then work in each one.
CREATE OR REPLACE FUNCTION list_tenant_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT id FROM tenants ORDER BY created_at $$;

REVOKE ALL ON FUNCTION auth_session_user(text), auth_login_user(text, text), auth_agent(uuid), auth_agent_enroll(text, text), auth_reset_user(text), list_tenant_ids() FROM PUBLIC;

-- Idempotent: switches RLS on and adds the tenant policy to every table that has a tenant_id column, and wires the tables that hang off a
-- user instead. Run again at the end of every migration run, so a table added later is covered without anyone remembering to.
CREATE OR REPLACE FUNCTION apply_rls() RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname NOT IN ('schema_migrations', 'tenants')
       AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.relname);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.relname AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant()) WITH CHECK (tenant_id = app_tenant())', r.relname);
    END IF;
  END LOOP;

  -- tenants: a company sees and edits only itself. The runtime role cannot create or delete companies (no policy, and no grant).
  ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'tenants' AND policyname = 'tenant_self') THEN
    CREATE POLICY tenant_self ON tenants FOR SELECT USING (id = app_tenant());
    CREATE POLICY tenant_self_update ON tenants FOR UPDATE USING (id = app_tenant()) WITH CHECK (id = app_tenant());
  END IF;

  -- Tables that belong to a person: visible only for people of the current company.
  FOR r IN SELECT unnest(ARRAY['sessions', 'user_sites', 'user_mfa', 'mfa_recovery_codes', 'password_resets']) AS relname LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', r.relname);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = r.relname AND policyname = 'tenant_isolation') THEN
      EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (user_id IN (SELECT id FROM users WHERE tenant_id = app_tenant())) WITH CHECK (user_id IN (SELECT id FROM users WHERE tenant_id = app_tenant()))', r.relname);
    END IF;
  END LOOP;
END $fn$;

-- Privileges of the runtime role (wms_app, created by the operator; see the deployment guide). Skipped when the role does not exist, so
-- a database without it behaves exactly as before. Idempotent; re-run after every migration run.
CREATE OR REPLACE FUNCTION apply_runtime_grants() RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN RETURN; END IF;
  GRANT USAGE ON SCHEMA public TO wms_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wms_app;
  REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM wms_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wms_app;
  REVOKE ALL ON schema_migrations FROM wms_app;
  REVOKE INSERT, DELETE ON tenants FROM wms_app;            -- companies are created by the owner role (seed/onboarding), never by the app
  REVOKE UPDATE, DELETE ON audit_log, ledger, serial_events FROM wms_app;   -- append-only for the app (also enforced by triggers)
  GRANT EXECUTE ON FUNCTION app_tenant(), auth_session_user(text), auth_login_user(text, text), auth_agent(uuid), auth_agent_enroll(text, text), auth_reset_user(text), list_tenant_ids(), auth_automation_endpoint(uuid) TO wms_app;
END $fn$;


-- A pick-to-light controller proves itself with an endpoint key; this resolves the endpoint (and so the company) before the request has one.
CREATE OR REPLACE FUNCTION auth_automation_endpoint(p_id uuid)
RETURNS TABLE (id uuid, tenant_id uuid, active boolean, inbound_key_hash text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT e.id, e.tenant_id, e.active, e.inbound_key_hash FROM automation_endpoints e WHERE e.id = p_id
$$;
REVOKE ALL ON FUNCTION auth_automation_endpoint(uuid) FROM PUBLIC;

SELECT apply_rls();
SELECT apply_runtime_grants();
