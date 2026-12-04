-- Core schema: tenants, sites, users, sessions, catalog, locations, stock and the append-only ledger.
-- Every business table carries tenant_id so one deployment can serve several customers (3PL) safely.

CREATE TABLE tenants (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug       text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,40}$'),
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sites (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  code       text NOT NULL,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  email          text NOT NULL,
  name           text NOT NULL,
  role           text NOT NULL CHECK (role IN ('Viewer','Operator','Supervisor','Manager','Admin')),
  password_hash  text NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  failed_logins  integer NOT NULL DEFAULT 0,
  locked_until   timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, email),
  UNIQUE (id, tenant_id),
  CHECK (email = lower(email))
);

-- Which sites a user may work in. Admins are still listed explicitly: access is never implied.
CREATE TABLE user_sites (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  site_id uuid NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, site_id)
);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text
);
CREATE INDEX sessions_user_idx ON sessions(user_id);

CREATE TABLE products (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  sku            text NOT NULL,
  name           text NOT NULL,
  barcode        text,
  uom            text NOT NULL DEFAULT 'EA',
  units_per_case integer NOT NULL DEFAULT 1 CHECK (units_per_case > 0),
  weight_kg      numeric(10,3) NOT NULL DEFAULT 0 CHECK (weight_kg >= 0),
  unit_cost      numeric(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  unit_price     numeric(12,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  min_stock      integer NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  max_stock      integer NOT NULL DEFAULT 0 CHECK (max_stock >= 0),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','draft','discontinued')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, sku),
  UNIQUE (id, tenant_id),
  CHECK (max_stock >= min_stock)
);

CREATE TABLE locations (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  site_id   uuid NOT NULL,
  code      text NOT NULL,
  type      text NOT NULL CHECK (type IN ('pick-bin','pallet','bulk','cold','staging','dock')),
  status    text NOT NULL DEFAULT 'active' CHECK (status IN ('active','blocked','maintenance','reserved')),
  capacity  integer NOT NULL DEFAULT 0 CHECK (capacity >= 0),
  UNIQUE (site_id, code),
  UNIQUE (id, tenant_id, site_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);

-- On-hand stock per site, product, location and lot. The database refuses impossible states.
CREATE TABLE inventory (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL,
  site_id     uuid NOT NULL,
  product_id  uuid NOT NULL,
  location_id uuid NOT NULL,
  lot         text NOT NULL DEFAULT '',
  expires_at  timestamptz,
  total       integer NOT NULL DEFAULT 0 CHECK (total >= 0),
  reserved    integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  hold        text CHECK (hold IN ('quarantine','qc_hold','damaged','expired')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, product_id, location_id, lot),
  UNIQUE (id, tenant_id, site_id),
  CHECK (reserved <= total),
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id),
  FOREIGN KEY (location_id, tenant_id, site_id) REFERENCES locations(id, tenant_id, site_id)
);
CREATE INDEX inventory_product_idx ON inventory(site_id, product_id);

-- Every change to on-hand, forever. Rows are never updated or deleted.
CREATE TABLE ledger (
  id              bigserial PRIMARY KEY,
  tenant_id       uuid NOT NULL,
  site_id         uuid NOT NULL,
  inventory_id    uuid NOT NULL,
  product_id      uuid NOT NULL,
  location_id     uuid NOT NULL,
  lot             text NOT NULL,
  delta           integer NOT NULL CHECK (delta <> 0),
  balance         integer NOT NULL CHECK (balance >= 0),
  reason          text NOT NULL,
  ref             text,
  actor_user_id   uuid REFERENCES users(id),
  idempotency_key text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (inventory_id, tenant_id, site_id) REFERENCES inventory(id, tenant_id, site_id)
);
CREATE UNIQUE INDEX ledger_idempotency_idx ON ledger(tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX ledger_inventory_idx ON ledger(inventory_id, id);

CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  tenant_id  uuid NOT NULL,
  user_id    uuid,
  action     text NOT NULL,
  entity     text,
  details    jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_idx ON audit_log(tenant_id, id DESC);

CREATE FUNCTION forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = '55000';
END $$;
CREATE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION forbid_change();
CREATE TRIGGER audit_append_only BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION forbid_change();
