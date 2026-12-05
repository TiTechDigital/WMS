-- A print agent is a small program on the warehouse network that fetches labels from the server and prints them locally,
-- so a cloud-hosted server can reach printers it could never connect to directly.
ALTER TABLE devices DROP CONSTRAINT IF EXISTS devices_kind_check;
ALTER TABLE devices ADD CONSTRAINT devices_kind_check CHECK (kind IN ('handheld','printer','agent'));
ALTER TABLE devices ADD COLUMN agent_id uuid REFERENCES devices(id) ON DELETE SET NULL;

CREATE TABLE print_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  printer_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  zpl text NOT NULL,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','printing','printed','failed')),
  error text,
  requested_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  finished_at timestamptz
);
CREATE INDEX print_jobs_queue ON print_jobs(printer_id, status, created_at);
CREATE INDEX print_jobs_tenant ON print_jobs(tenant_id, created_at DESC);

-- When on, writes made from the handheld screens are refused unless they come from an enrolled, switched-on device.
ALTER TABLE tenants ADD COLUMN require_enrolled_handhelds boolean NOT NULL DEFAULT false;
