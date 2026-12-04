-- License plates: a labelled pallet or carton of one product and lot at a location. They describe stock; the inventory rows stay the source of truth.
CREATE TABLE lpns (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  number      text NOT NULL,
  type        text NOT NULL DEFAULT 'pallet' CHECK (type IN ('pallet','case','tote')),
  location_id uuid NOT NULL,
  product_id  uuid NOT NULL,
  lot         text NOT NULL DEFAULT '',
  expires_at  timestamptz,
  quantity    integer NOT NULL CHECK (quantity > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  FOREIGN KEY (location_id, tenant_id, site_id) REFERENCES locations(id, tenant_id, site_id),
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
CREATE INDEX lpns_site_stock ON lpns(site_id, location_id, product_id);
