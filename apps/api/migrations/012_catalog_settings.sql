-- Warehouse rules (one document per company) and master records (suppliers, customers, employees) kept as validated JSON documents.
CREATE TABLE tenant_settings (
  tenant_id  uuid PRIMARY KEY REFERENCES tenants(id),
  rules      jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE master_records (
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  kind       text NOT NULL CHECK (kind IN ('supplier','customer','employee')),
  key        text NOT NULL CHECK (length(key) BETWEEN 1 AND 80),
  name       text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  data       jsonb NOT NULL,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, key)
);
