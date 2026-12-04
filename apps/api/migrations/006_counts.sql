-- Cycle count sheets. Counting is blind: expected is stored for review but the counter only enters what they find.
CREATE TABLE count_sheets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  site_id      uuid NOT NULL,
  number       text NOT NULL,
  name         text NOT NULL,
  scope        text NOT NULL DEFAULT 'Custom',
  status       text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','review','completed','cancelled')),
  scheduled_for timestamptz,
  created_by   uuid REFERENCES users(id),
  counted_by   uuid REFERENCES users(id),
  approved_by  uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  CHECK (approved_by IS NULL OR counted_by IS NULL OR approved_by <> counted_by)  -- the counter never signs off their own count
);
CREATE TABLE count_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  sheet_id     uuid NOT NULL,
  inventory_id uuid NOT NULL REFERENCES inventory(id),
  expected     integer NOT NULL CHECK (expected >= 0),
  counted      integer CHECK (counted >= 0),
  UNIQUE (sheet_id, inventory_id),
  FOREIGN KEY (sheet_id, tenant_id) REFERENCES count_sheets(id, tenant_id) ON DELETE CASCADE
);
