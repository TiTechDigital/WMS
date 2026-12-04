-- Serial numbers (one row per unit, with its history) and kits (a recipe of components, with a build log).
CREATE TABLE serial_units (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  serial      text NOT NULL CHECK (serial ~ '^[A-Z0-9][A-Z0-9-]{2,39}$'),
  product_id  uuid NOT NULL,
  lot         text NOT NULL DEFAULT '',
  location_id uuid REFERENCES locations(id),
  status      text NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock','shipped','returned','scrapped')),
  order_id    uuid,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, serial),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id),
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id)
);
CREATE INDEX serial_units_product ON serial_units(site_id, product_id, status);
CREATE TABLE serial_events (
  id        bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  unit_id   uuid NOT NULL,
  at        timestamptz NOT NULL DEFAULT now(),
  status    text NOT NULL,
  user_id   uuid REFERENCES users(id),
  ref       text,
  FOREIGN KEY (unit_id, tenant_id) REFERENCES serial_units(id, tenant_id) ON DELETE CASCADE
);
CREATE TRIGGER serial_events_append_only BEFORE UPDATE OR DELETE ON serial_events FOR EACH ROW EXECUTE FUNCTION forbid_change();

CREATE TABLE kits (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  sku       text NOT NULL,
  name      text NOT NULL,
  UNIQUE (tenant_id, sku),
  UNIQUE (id, tenant_id)
);
CREATE TABLE kit_components (
  kit_id     uuid NOT NULL,
  tenant_id  uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (kit_id, product_id),
  FOREIGN KEY (kit_id, tenant_id) REFERENCES kits(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
CREATE TABLE kit_builds (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL,
  site_id    uuid NOT NULL,
  number     text NOT NULL,
  kit_id     uuid NOT NULL,
  quantity   integer NOT NULL CHECK (quantity > 0),
  user_id    uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (kit_id, tenant_id) REFERENCES kits(id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
