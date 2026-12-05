-- Connections to automation: conveyors, sorters, robots and pick-to-light controllers, usually through their middleware.
-- Stokka sends signed events to each endpoint's address, retrying when it does not answer, and accepts a pick confirmation back.
CREATE TABLE automation_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  kind text NOT NULL CHECK (kind IN ('conveyor','robot','pick_to_light','generic')),
  url text NOT NULL CHECK (length(url) <= 500),
  secret text NOT NULL,                 -- signs what Stokka sends (the receiver holds a copy)
  inbound_key_hash text NOT NULL,       -- proves a pick confirmation really comes from this endpoint
  events text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE TABLE automation_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  endpoint_id uuid NOT NULL REFERENCES automation_endpoints(id) ON DELETE CASCADE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX automation_due ON automation_deliveries(next_attempt_at) WHERE status = 'pending';
CREATE INDEX automation_recent ON automation_deliveries(tenant_id, created_at DESC);
