-- Carrier integrations: a company connects its own carrier accounts (GLS, BRT, DHL, UPS, or a custom carrier with its own price table).
-- Secrets are stored encrypted (AES-256-GCM, key in the environment) and are never returned by the API.
CREATE TABLE carrier_accounts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  kind        text NOT NULL CHECK (kind IN ('gls','brt','dhl','ups','custom')),
  name        text NOT NULL CHECK (length(trim(name)) > 0),
  active      boolean NOT NULL DEFAULT true,
  test_mode   boolean NOT NULL DEFAULT true,
  config      jsonb NOT NULL DEFAULT '{}'::jsonb,
  credentials text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (id, tenant_id)
);

-- Where a parcel goes. Orders created before this have none; the pack screen asks for it.
ALTER TABLE orders ADD COLUMN ship_to jsonb;

ALTER TABLE shipments
  ADD COLUMN carrier_account_id uuid,
  ADD COLUMN carrier_shipment_id text,
  ADD COLUMN currency text NOT NULL DEFAULT 'EUR',
  ADD COLUMN tracking_status text NOT NULL DEFAULT 'created' CHECK (tracking_status IN ('created','in_transit','out_for_delivery','delivered','exception','returned')),
  ADD COLUMN tracking_checked_at timestamptz,
  ADD FOREIGN KEY (carrier_account_id, tenant_id) REFERENCES carrier_accounts(id, tenant_id);

-- The label itself (base64) so it can be reprinted any time. Carriers that return one document for all parcels store it on parcel 1.
ALTER TABLE shipment_cartons
  ADD COLUMN label_format text CHECK (label_format IN ('pdf','zpl','png','gif','svg')),
  ADD COLUMN label_data text;

CREATE TABLE tracking_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  shipment_id uuid NOT NULL,
  tracking    text NOT NULL,
  status      text NOT NULL,
  description text NOT NULL,
  location    text,
  occurred_at timestamptz NOT NULL,
  UNIQUE (shipment_id, tracking, occurred_at, description),
  FOREIGN KEY (shipment_id, tenant_id) REFERENCES shipments(id, tenant_id) ON DELETE CASCADE
);
