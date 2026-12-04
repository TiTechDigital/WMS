-- Outbound: orders, lines and the stock reserved for them.
CREATE TABLE orders (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  site_id    uuid NOT NULL,
  number     text NOT NULL,
  customer   text NOT NULL DEFAULT '',
  status     text NOT NULL DEFAULT 'new' CHECK (status IN ('new','allocated','picked','shipped','cancelled')),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  shipped_at timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
CREATE TABLE order_lines (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  order_id   uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
CREATE TABLE reservations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  order_line_id uuid NOT NULL,
  inventory_id  uuid NOT NULL REFERENCES inventory(id),
  quantity      integer NOT NULL CHECK (quantity > 0),
  picked        boolean NOT NULL DEFAULT false,
  FOREIGN KEY (order_line_id, tenant_id) REFERENCES order_lines(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX reservations_inventory ON reservations(inventory_id);
