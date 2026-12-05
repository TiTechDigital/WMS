-- Indexes for large companies: the lists the screens page through and the filters they use.
CREATE INDEX IF NOT EXISTS inventory_site_idx ON inventory(tenant_id, site_id, id);
CREATE INDEX IF NOT EXISTS inventory_location_idx ON inventory(location_id);
CREATE INDEX IF NOT EXISTS orders_site_created_idx ON orders(tenant_id, site_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS orders_site_status_idx ON orders(tenant_id, site_id, status);
CREATE INDEX IF NOT EXISTS order_lines_order_idx ON order_lines(order_id);
CREATE INDEX IF NOT EXISTS ledger_site_idx ON ledger(tenant_id, site_id, id DESC);
CREATE INDEX IF NOT EXISTS ledger_product_idx ON ledger(tenant_id, site_id, product_id, id DESC);
CREATE INDEX IF NOT EXISTS products_sku_prefix_idx ON products(tenant_id, lower(sku) text_pattern_ops);
CREATE INDEX IF NOT EXISTS locations_code_prefix_idx ON locations(tenant_id, site_id, lower(code) text_pattern_ops);
CREATE INDEX IF NOT EXISTS adjustments_site_idx ON adjustments(tenant_id, site_id, created_at DESC);
