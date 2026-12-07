CREATE TABLE titecherp_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  site_id uuid NOT NULL,
  erp_name text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  endpoint_id uuid REFERENCES automation_endpoints(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  UNIQUE (tenant_id, site_id, erp_name),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);

ALTER TABLE orders ADD COLUMN titecherp_connection_id uuid;
ALTER TABLE orders ADD FOREIGN KEY (titecherp_connection_id, tenant_id)
  REFERENCES titecherp_connections(id, tenant_id);

CREATE FUNCTION auth_titecherp_connection(p_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, site_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.tenant_id, c.site_id FROM titecherp_connections c
  WHERE c.token_hash = p_hash AND c.active
$$;
REVOKE ALL ON FUNCTION auth_titecherp_connection(text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION auth_titecherp_connection(text) TO wms_app;
  END IF;
END $$;
