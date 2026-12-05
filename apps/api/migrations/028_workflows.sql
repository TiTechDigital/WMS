-- Company workflows: conditions on an event, and what to do (require a role, block, flag). Evaluated on the server.
CREATE TABLE workflows (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL,
  event      text NOT NULL,
  active     boolean NOT NULL DEFAULT true,
  conditions jsonb NOT NULL DEFAULT '[]',
  action     jsonb NOT NULL,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name)
);
CREATE INDEX workflows_event_idx ON workflows(tenant_id, event) WHERE active;
