-- Transfer orders (requested, moved, completed) and return authorisations (RMA).
CREATE TABLE transfer_orders (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  site_id          uuid NOT NULL,
  number           text NOT NULL,
  type             text NOT NULL CHECK (type IN ('internal','replenishment')),
  from_location_id uuid NOT NULL REFERENCES locations(id),
  to_location_id   uuid NOT NULL REFERENCES locations(id),
  status           text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','in_transit','completed','cancelled')),
  reason           text NOT NULL DEFAULT '',
  requested_by     uuid REFERENCES users(id),
  assigned_to      uuid REFERENCES users(id),
  created_at       timestamptz NOT NULL DEFAULT now(),
  completed_at     timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  CHECK (from_location_id <> to_location_id)
);
CREATE TABLE transfer_lines (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  transfer_id uuid NOT NULL,
  product_id  uuid NOT NULL,
  quantity    integer NOT NULL CHECK (quantity > 0),
  FOREIGN KEY (transfer_id, tenant_id) REFERENCES transfer_orders(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);

CREATE TABLE rma_orders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  site_id      uuid NOT NULL,
  number       text NOT NULL,
  order_number text NOT NULL DEFAULT '',
  customer     text NOT NULL DEFAULT '',
  reason       text NOT NULL DEFAULT '',
  status       text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','authorized','rejected','closed')),
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
CREATE TABLE rma_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  rma_id       uuid NOT NULL,
  product_id   uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity > 0),
  unit_price   numeric(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  received_qty integer NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  disposition  text CHECK (disposition IN ('restock','quarantine','scrap')),
  FOREIGN KEY (rma_id, tenant_id) REFERENCES rma_orders(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
