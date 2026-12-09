-- FedEx joins the built-in carriers. Custom connections (any other carrier, entered by the customer) must pass a manual review before they go live.
ALTER TABLE carrier_accounts DROP CONSTRAINT carrier_accounts_kind_check;
ALTER TABLE carrier_accounts ADD CONSTRAINT carrier_accounts_kind_check CHECK (kind IN ('gls','brt','dhl','ups','fedex','custom'));
ALTER TABLE carrier_accounts
  ADD COLUMN catalog_id text,
  ADD COLUMN review_status text NOT NULL DEFAULT 'approved' CHECK (review_status IN ('pending','approved','rejected')),
  ADD COLUMN review_note text,
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN reviewed_at timestamptz,
  ADD COLUMN reviewed_by text;

-- Reviewers are Stokka staff, not members of the customer's company, so they work across companies through two narrow functions
-- (the API only calls them for people on the reviewer list). Row security keeps every other path company-by-company.
CREATE FUNCTION platform_carrier_requests(p_status text)
RETURNS TABLE (id uuid, tenant_name text, tenant_slug text, name text, catalog_id text, config jsonb, review_status text, review_note text, submitted_at timestamptz, reviewed_at timestamptz, reviewed_by text, active boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT a.id, t.name, t.slug, a.name, a.catalog_id, a.config, a.review_status, a.review_note, a.submitted_at, a.reviewed_at, a.reviewed_by, a.active
    FROM carrier_accounts a JOIN tenants t ON t.id = a.tenant_id
   WHERE a.kind = 'custom' AND (p_status IS NULL OR a.review_status = p_status)
   ORDER BY a.submitted_at DESC NULLS LAST LIMIT 200
$$;
CREATE FUNCTION platform_review_carrier(p_id uuid, p_approve boolean, p_note text, p_by text)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (
    UPDATE carrier_accounts SET review_status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, active = p_approve,
           review_note = NULLIF(trim(p_note), ''), reviewed_at = now(), reviewed_by = p_by
     WHERE id = p_id AND kind = 'custom' AND review_status = 'pending' RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;
REVOKE ALL ON FUNCTION platform_carrier_requests(text), platform_review_carrier(uuid, boolean, text, text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION platform_carrier_requests(text), platform_review_carrier(uuid, boolean, text, text) TO wms_app;
  END IF;
END $$;
