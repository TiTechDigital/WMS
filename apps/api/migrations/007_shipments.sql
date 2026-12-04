-- Shipments: carrier, service, cartons and tracking for an order. Labels themselves come from the carrier; we record what was issued.
CREATE TABLE shipments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  site_id      uuid NOT NULL,
  number       text NOT NULL,
  order_id     uuid NOT NULL,
  carrier      text NOT NULL,
  service      text NOT NULL,
  cost         numeric(12,2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
  transit_days integer NOT NULL DEFAULT 0 CHECK (transit_days >= 0),
  status       text NOT NULL DEFAULT 'labelled' CHECK (status IN ('labelled','voided')),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id)
);
-- An order has at most one live set of labels; voiding frees it for a new one.
CREATE UNIQUE INDEX shipments_one_live_per_order ON shipments(order_id) WHERE status = 'labelled';
CREATE TABLE shipment_cartons (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  shipment_id uuid NOT NULL,
  seq         integer NOT NULL CHECK (seq > 0),
  carton_code text NOT NULL,
  weight_kg   numeric(10,3) NOT NULL CHECK (weight_kg >= 0),
  tracking    text NOT NULL,
  items       jsonb NOT NULL,
  UNIQUE (shipment_id, seq),
  FOREIGN KEY (shipment_id, tenant_id) REFERENCES shipments(id, tenant_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX shipment_tracking_unique ON shipment_cartons(tenant_id, tracking);
