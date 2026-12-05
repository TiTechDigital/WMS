-- Handheld terminals and label printers a company has registered.
CREATE TABLE devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id uuid REFERENCES sites(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('handheld','printer')),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  active boolean NOT NULL DEFAULT true,
  -- handhelds: a one-time code that binds a physical device, then a token only that device holds (stored hashed)
  enrollment_code_hash text,
  enrollment_expires_at timestamptz,
  token_hash text,
  enrolled_at timestamptz,
  last_seen_at timestamptz,
  -- printers on the local network
  host text,
  port integer CHECK (port IS NULL OR port BETWEEN 1 AND 65535),
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX devices_tenant ON devices(tenant_id, kind);
CREATE UNIQUE INDEX devices_code ON devices(enrollment_code_hash) WHERE enrollment_code_hash IS NOT NULL;
