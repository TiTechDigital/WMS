-- Adjustments and cycle counts: requested by one person, approved by another, applied through the ledger.
CREATE TABLE adjustments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  site_id      uuid NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('adjustment','count')),
  inventory_id uuid NOT NULL REFERENCES inventory(id),
  delta        integer,                 -- adjustments: signed change
  counted_qty  integer CHECK (counted_qty >= 0), -- counts: what was found
  system_qty   integer NOT NULL,        -- on hand when requested
  reason       text NOT NULL,
  status       text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  requested_by uuid NOT NULL REFERENCES users(id),
  decided_by   uuid REFERENCES users(id),
  decided_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  CHECK ((kind = 'adjustment' AND delta IS NOT NULL AND delta <> 0) OR (kind = 'count' AND counted_qty IS NOT NULL)),
  CHECK (decided_by IS NULL OR decided_by <> requested_by)  -- separation of duties, enforced by the database
);
