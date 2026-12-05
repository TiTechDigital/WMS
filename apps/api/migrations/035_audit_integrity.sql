-- Audit integrity: TRUNCATE protection and tamper-evident sealing of the audit log.

-- Row triggers already forbid UPDATE/DELETE on the append-only tables; TRUNCATE skips row triggers, so it gets its own. The runtime role has no
-- TRUNCATE privilege at all (migration 034); this trigger also stops an accidental TRUNCATE by the owner. Maintenance (test resets, a deliberate
-- purge) must say so explicitly: SET LOCAL app.allow_truncate = 'on'. That is a speed bump, not a lock: the owner can always drop the trigger.
CREATE FUNCTION forbid_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_truncate', true) = 'on' THEN RETURN NULL; END IF;
  RAISE EXCEPTION '% cannot be truncated', TG_TABLE_NAME USING ERRCODE = '55000';
END $$;
CREATE TRIGGER audit_no_truncate BEFORE TRUNCATE ON audit_log FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON ledger FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER serial_events_no_truncate BEFORE TRUNCATE ON serial_events FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

-- A seal covers a run of audit rows of one company and chains to the previous seal: seal_hash = SHA-256(prev_hash, range, count, hash of the rows).
-- Changing, deleting or inserting a sealed row, or removing or editing a seal, breaks the chain from that point on. Sealing is a separate,
-- periodic step, so writing an audit row never waits on it.
CREATE TABLE audit_seals (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  from_id    bigint NOT NULL,
  to_id      bigint NOT NULL,
  row_count  int NOT NULL,
  prev_hash  text NOT NULL,
  seal_hash  text NOT NULL,
  sealed_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (from_id <= to_id),
  UNIQUE (tenant_id, from_id)
);
CREATE INDEX audit_seals_tenant_idx ON audit_seals(tenant_id, id);
CREATE TRIGGER audit_seals_append_only BEFORE UPDATE OR DELETE ON audit_seals FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_seals_no_truncate BEFORE TRUNCATE ON audit_seals FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();

-- Same privileges as before, plus the seals: read and append only.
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
  GRANT EXECUTE ON FUNCTION app_tenant(), auth_session_user(text), auth_login_user(text, text), auth_agent(uuid), auth_agent_enroll(text, text), auth_reset_user(text), list_tenant_ids(), auth_automation_endpoint(uuid) TO wms_app;
END $fn$;

SELECT apply_rls();
SELECT apply_runtime_grants();
