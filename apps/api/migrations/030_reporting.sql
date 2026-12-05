-- Reporting: end-of-day stock snapshots (so "stock on a past date" and storage billing need no full ledger scan).
-- A snapshot is the on-hand total of every stock record at the end of a UTC day, built from the ledger.
-- Unit cost and location type are those of the day the snapshot was taken, not historic.
CREATE TABLE stock_snapshots (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id      uuid NOT NULL,
  day          date NOT NULL,
  inventory_id uuid NOT NULL,
  product_id   uuid NOT NULL,
  location_id  uuid NOT NULL,
  lot          text NOT NULL,
  total        integer NOT NULL CHECK (total > 0),
  unit_cost    numeric(12,2) NOT NULL DEFAULT 0,
  loc_type     text NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, site_id, day, inventory_id)
);
CREATE INDEX stock_snapshots_product ON stock_snapshots(tenant_id, site_id, product_id, day);
CREATE TABLE snapshot_runs (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id   uuid NOT NULL,
  day       date NOT NULL,
  rows      integer NOT NULL,
  taken_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, site_id, day)
);
CREATE INDEX IF NOT EXISTS ledger_site_time ON ledger(tenant_id, site_id, created_at);
