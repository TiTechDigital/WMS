-- Inbound: advance shipment notices (ASN) and their lines. Receiving posts to the stock ledger.
CREATE TABLE inbound_orders (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  number      text NOT NULL,
  po_number   text NOT NULL DEFAULT '',
  supplier    text NOT NULL DEFAULT '',
  status      text NOT NULL DEFAULT 'expected' CHECK (status IN ('expected','receiving','received','cancelled')),
  expected_at timestamptz,
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);

CREATE TABLE inbound_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  inbound_id   uuid NOT NULL,
  product_id   uuid NOT NULL,
  expected_qty integer NOT NULL CHECK (expected_qty > 0),
  received_qty integer NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  FOREIGN KEY (inbound_id, tenant_id) REFERENCES inbound_orders(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
CREATE INDEX inbound_lines_inbound ON inbound_lines(inbound_id);
