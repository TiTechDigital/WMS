-- Public API keys, idempotency records and EDI (EDIFACT) trading partners and messages.

-- A key belongs to a company, may be limited to one site, carries scopes and can expire or be revoked. Only a hash is stored.
CREATE TABLE api_keys (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  prefix       text NOT NULL,
  key_hash     text NOT NULL UNIQUE,
  scopes       text[] NOT NULL,
  site_id      uuid,
  expires_at   timestamptz,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_by   uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX api_keys_tenant ON api_keys(tenant_id);

-- Resolves a key (and so its company) before the request has one.
CREATE FUNCTION auth_api_key(p_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, name text, scopes text[], site_id uuid, expires_at timestamptz, revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.id, k.tenant_id, k.name, k.scopes, k.site_id, k.expires_at, k.revoked_at FROM api_keys k WHERE k.key_hash = p_hash
$$;
REVOKE ALL ON FUNCTION auth_api_key(text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION auth_api_key(text) TO wms_app;
  END IF;
END $$;

-- A repeated POST with the same Idempotency-Key gets the first answer back instead of doing the work twice.
CREATE TABLE api_idempotency (
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key_id       uuid NOT NULL,
  idem_key     text NOT NULL,
  request_hash text NOT NULL,
  status_code  integer NOT NULL,
  response     jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key_id, idem_key)
);
CREATE INDEX api_idempotency_age ON api_idempotency(created_at);

-- A retailer (or any partner) we exchange EDIFACT with. `partner_id` is the id in their UNB sender field (usually a GLN), `our_id` ours.
CREATE TABLE edi_partners (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  partner_id text NOT NULL CHECK (char_length(partner_id) BETWEEN 1 AND 35),
  partner_qualifier text NOT NULL DEFAULT '14' CHECK (char_length(partner_qualifier) <= 4),
  our_id     text NOT NULL CHECK (char_length(our_id) BETWEEN 1 AND 35),
  our_qualifier text NOT NULL DEFAULT '14' CHECK (char_length(our_qualifier) <= 4),
  site_id    uuid NOT NULL,
  customer   text NOT NULL DEFAULT '' CHECK (char_length(customer) <= 120),
  send_desadv boolean NOT NULL DEFAULT true,
  active     boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (tenant_id, partner_id),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);

CREATE TABLE edi_messages (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  partner_id    uuid,
  direction     text NOT NULL CHECK (direction IN ('in','out')),
  message_type  text NOT NULL CHECK (char_length(message_type) <= 10),
  interchange_ref text NOT NULL,
  status        text NOT NULL CHECK (status IN ('processed','error','pending','sent')),
  order_number  text,
  raw           text NOT NULL,
  error         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  processed_at  timestamptz,
  FOREIGN KEY (partner_id, tenant_id) REFERENCES edi_partners(id, tenant_id) ON DELETE CASCADE
);
-- The same interchange arriving twice is recognised and not processed again; a rejected one may be sent again once fixed.
CREATE UNIQUE INDEX edi_messages_once ON edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref) WHERE status <> 'error';
CREATE INDEX edi_messages_recent ON edi_messages(tenant_id, created_at DESC);
CREATE INDEX edi_messages_order ON edi_messages(tenant_id, order_number);
