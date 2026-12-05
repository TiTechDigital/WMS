-- Idle timeout: a session that has not been used for SESSION_IDLE_MINUTES stops working (0 turns the check off). The clock is moved at most once a minute.
ALTER TABLE sessions ADD COLUMN last_seen_at timestamptz NOT NULL DEFAULT now();

DROP FUNCTION auth_session_user(text);
CREATE FUNCTION auth_session_user(p_hash text, p_idle_minutes int DEFAULT 0)
RETURNS TABLE (id uuid, tenant_id uuid, email text, name text, role text, extra_modules text[], hidden_modules text[], portal_customer text,
               session_id uuid, device_id uuid, mfa_verified_at timestamptz, mfa_enabled boolean, mfa_required_for_admins boolean, site_ids uuid[])
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  UPDATE sessions SET last_seen_at = now()
   WHERE token_hash = p_hash AND last_seen_at < now() - interval '1 minute' AND expires_at > now()
     AND (p_idle_minutes <= 0 OR last_seen_at > now() - make_interval(mins => p_idle_minutes));
  RETURN QUERY
  SELECT u.id, u.tenant_id, u.email, u.name, u.role::text, u.extra_modules, u.hidden_modules, u.portal_customer,
         s.id, s.device_id, s.mfa_verified_at, (m.enabled_at IS NOT NULL), t.mfa_required_for_admins,
         COALESCE(array_agg(us.site_id) FILTER (WHERE us.site_id IS NOT NULL), '{}')
    FROM sessions s JOIN users u ON u.id = s.user_id JOIN tenants t ON t.id = u.tenant_id
    LEFT JOIN user_mfa m ON m.user_id = u.id LEFT JOIN user_sites us ON us.user_id = u.id
   WHERE s.token_hash = p_hash AND s.expires_at > now() AND u.active
     AND (p_idle_minutes <= 0 OR s.last_seen_at > now() - make_interval(mins => p_idle_minutes))
   GROUP BY u.id, s.id, m.enabled_at, t.mfa_required_for_admins;
END $$;
REVOKE ALL ON FUNCTION auth_session_user(text, int) FROM PUBLIC;

CREATE OR REPLACE FUNCTION apply_runtime_grants() RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN RETURN; END IF;
  GRANT USAGE ON SCHEMA public TO wms_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO wms_app;
  REVOKE TRUNCATE, TRIGGER, REFERENCES ON ALL TABLES IN SCHEMA public FROM wms_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO wms_app;
  REVOKE ALL ON schema_migrations FROM wms_app;
  REVOKE INSERT, DELETE ON tenants FROM wms_app;
  REVOKE UPDATE, DELETE ON audit_log, ledger, serial_events, audit_seals FROM wms_app;
  GRANT EXECUTE ON FUNCTION app_tenant(), auth_session_user(text, int), auth_login_user(text, text), auth_agent(uuid), auth_agent_enroll(text, text), auth_reset_user(text), list_tenant_ids(), auth_automation_endpoint(uuid) TO wms_app;
END $fn$;
SELECT apply_runtime_grants();
