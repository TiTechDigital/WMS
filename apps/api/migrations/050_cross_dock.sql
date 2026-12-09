-- Cross-docking: received goods that went straight to waiting orders without being put away.
CREATE TABLE cross_docks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  inbound_id  uuid NOT NULL,
  order_id    uuid NOT NULL,
  product_id  uuid NOT NULL,
  location_id uuid NOT NULL REFERENCES locations(id),
  quantity    integer NOT NULL CHECK (quantity > 0),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (inbound_id, tenant_id) REFERENCES inbound_orders(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
CREATE INDEX cross_docks_site ON cross_docks(site_id, created_at DESC);
CREATE INDEX cross_docks_inbound ON cross_docks(inbound_id);
