-- Stokka Shipping: clients ship through Stokka's own EasyPost / Sendcloud accounts and pay Stokka, not the aggregator.
ALTER TABLE carrier_accounts DROP CONSTRAINT carrier_accounts_kind_check;
ALTER TABLE carrier_accounts ADD CONSTRAINT carrier_accounts_kind_check CHECK (kind IN ('gls','brt','dhl','ups','fedex','easypost','sendcloud','stokka','custom'));

-- What one company pays: carrier price + markup_pct + label_fee per parcel, plus monthly_fee. Stokka sets these per company.
CREATE TABLE shipping_terms (
  tenant_id    uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  markup_pct   numeric(6,2)  NOT NULL DEFAULT 15 CHECK (markup_pct BETWEEN 0 AND 500),
  label_fee    numeric(10,2) NOT NULL DEFAULT 0.25 CHECK (label_fee >= 0),
  monthly_fee  numeric(10,2) NOT NULL DEFAULT 0 CHECK (monthly_fee >= 0),
  credit_limit numeric(12,2) NOT NULL DEFAULT 200 CHECK (credit_limit >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now()
);

-- One row per label bought (positive) or refunded (negative). cost = what Stokka paid the aggregator, price = what the company owes Stokka.
CREATE TABLE shipping_usage (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  shipment_id uuid,
  kind        text NOT NULL CHECK (kind IN ('label','refund')),
  provider    text NOT NULL,
  description text NOT NULL,
  cost        numeric(12,2) NOT NULL,
  price       numeric(12,2) NOT NULL,
  currency    text NOT NULL DEFAULT 'EUR',
  invoiced_at timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shipping_usage_tenant_idx ON shipping_usage (tenant_id, created_at DESC);

-- Staff overview across companies (only called for reviewers).
CREATE FUNCTION platform_shipping_overview()
RETURNS TABLE (tenant_id uuid, company text, slug text, markup_pct numeric, label_fee numeric, monthly_fee numeric, credit_limit numeric, labels bigint, cost_unbilled numeric, price_unbilled numeric, price_month numeric, cost_month numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.name, t.slug, s.markup_pct, s.label_fee, s.monthly_fee, s.credit_limit,
         count(u.*) FILTER (WHERE u.kind = 'label' AND u.created_at >= date_trunc('month', now())),
         COALESCE(sum(u.cost) FILTER (WHERE u.invoiced_at IS NULL), 0), COALESCE(sum(u.price) FILTER (WHERE u.invoiced_at IS NULL), 0),
         COALESCE(sum(u.price) FILTER (WHERE u.created_at >= date_trunc('month', now())), 0), COALESCE(sum(u.cost) FILTER (WHERE u.created_at >= date_trunc('month', now())), 0)
    FROM shipping_terms s JOIN tenants t ON t.id = s.tenant_id LEFT JOIN shipping_usage u ON u.tenant_id = s.tenant_id
   GROUP BY t.id, t.name, t.slug, s.markup_pct, s.label_fee, s.monthly_fee, s.credit_limit ORDER BY t.name
$$;
CREATE FUNCTION platform_set_shipping_terms(p_tenant uuid, p_markup numeric, p_label_fee numeric, p_monthly numeric, p_limit numeric)
RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (UPDATE shipping_terms SET markup_pct = p_markup, label_fee = p_label_fee, monthly_fee = p_monthly, credit_limit = p_limit, updated_at = now() WHERE tenant_id = p_tenant RETURNING 1)
  SELECT EXISTS (SELECT 1 FROM u)
$$;
CREATE FUNCTION platform_mark_invoiced(p_tenant uuid) RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  WITH u AS (UPDATE shipping_usage SET invoiced_at = now() WHERE tenant_id = p_tenant AND invoiced_at IS NULL RETURNING 1) SELECT count(*)::int FROM u
$$;
REVOKE ALL ON FUNCTION platform_shipping_overview(), platform_set_shipping_terms(uuid, numeric, numeric, numeric, numeric), platform_mark_invoiced(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION platform_shipping_overview(), platform_set_shipping_terms(uuid, numeric, numeric, numeric, numeric), platform_mark_invoiced(uuid) TO wms_app;
  END IF;
END $$;
