-- Customer-facing tracking page: a link per shipment that the end customer opens without an account.
-- The secret is a random bearer value kept so the link can be shown again; "rotate" replaces it and kills the old link, "disable" switches the page off.
ALTER TABLE shipments
  ADD COLUMN track_secret  text,
  ADD COLUMN track_enabled boolean NOT NULL DEFAULT true;

-- People who asked for an email when the parcel moves. Each has a private unsubscribe secret.
CREATE TABLE tracking_subscriptions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id),
  shipment_id     uuid NOT NULL,
  email           text NOT NULL CHECK (char_length(email) BETWEEN 5 AND 120),
  locale          text NOT NULL DEFAULT 'en' CHECK (locale IN ('en','it','sq')),
  unsub_secret    text NOT NULL,
  notified_status text NOT NULL DEFAULT 'created',
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shipment_id, email),
  FOREIGN KEY (shipment_id, tenant_id) REFERENCES shipments(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX tracking_subscriptions_shipment ON tracking_subscriptions(shipment_id);

-- The public page proves itself with the shipment id and secret; this resolves the shipment (and so the company) before the request has one.
CREATE OR REPLACE FUNCTION auth_shipment_track(p_id uuid)
RETURNS TABLE (id uuid, tenant_id uuid, secret text, enabled boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT s.id, s.tenant_id, s.track_secret, s.track_enabled FROM shipments s WHERE s.id = p_id
$$;
REVOKE ALL ON FUNCTION auth_shipment_track(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN GRANT EXECUTE ON FUNCTION auth_shipment_track(uuid) TO wms_app; END IF;
END $$;
