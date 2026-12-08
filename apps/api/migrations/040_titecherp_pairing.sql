-- One-click pairing: an approved, single-use, short-lived code the ERP server redeems for its credentials.
-- The code is stored only as a hash. Credentials are created at redeem time, so none is ever stored in readable form.
CREATE TABLE titecherp_pairings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  site_id uuid NOT NULL,
  erp_name text NOT NULL,
  callback_url text NOT NULL,
  code_hash text NOT NULL UNIQUE,
  created_by uuid,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);

-- Redeeming happens before the request belongs to a company, so this resolves and burns the code in one atomic step.
CREATE FUNCTION consume_titecherp_pairing(p_hash text)
RETURNS TABLE (tenant_id uuid, site_id uuid, erp_name text, callback_url text, created_by uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE titecherp_pairings p SET used_at = now()
  WHERE p.code_hash = p_hash AND p.used_at IS NULL AND p.expires_at > now()
  RETURNING p.tenant_id, p.site_id, p.erp_name, p.callback_url, p.created_by
$$;
REVOKE ALL ON FUNCTION consume_titecherp_pairing(text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION consume_titecherp_pairing(text) TO wms_app;
  END IF;
END $$;
