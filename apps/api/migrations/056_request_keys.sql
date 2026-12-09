-- A change made on a device without a connection is sent later, maybe more than once (the answer can get lost on the way back).
-- The device gives each change a key; the first time it is done its answer is kept here, and a repeat gets that answer instead of doing the work again.
CREATE TABLE request_keys (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  idem_key   text NOT NULL CHECK (char_length(idem_key) BETWEEN 8 AND 80),
  result     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, idem_key)
);
CREATE INDEX request_keys_age ON request_keys(created_at);
