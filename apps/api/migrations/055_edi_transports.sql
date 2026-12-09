-- EDI: more message types, product cross-references, per-partner transport (SFTP, AS2) and format profile; shared rate limiting.

ALTER TABLE edi_partners
  ADD COLUMN transport text NOT NULL DEFAULT 'api' CHECK (transport IN ('api','sftp','as2')),
  ADD COLUMN transport_config jsonb NOT NULL DEFAULT '{}',   -- non-secret settings: host, port, user, folders, AS2 ids and url
  ADD COLUMN secrets_enc text,                               -- passwords and private keys, encrypted with EDI_SECRET_KEY
  ADD COLUMN partner_cert text,                              -- AS2: the partner's public certificate (PEM)
  ADD COLUMN our_cert text,                                  -- AS2: our public certificate (PEM)
  ADD COLUMN profile jsonb NOT NULL DEFAULT '{}',            -- message variants: version, GTIN qualifier, labelling, units
  ADD COLUMN send_ordrsp boolean NOT NULL DEFAULT false,
  ADD COLUMN send_invoic boolean NOT NULL DEFAULT false,
  ADD COLUMN send_contrl boolean NOT NULL DEFAULT false;

ALTER TABLE edi_messages DROP CONSTRAINT edi_messages_status_check;
ALTER TABLE edi_messages ADD CONSTRAINT edi_messages_status_check CHECK (status IN ('processed','error','pending','sent','acked','nacked'));
ALTER TABLE edi_messages
  ADD COLUMN transport_ref text,             -- AS2 message id or file name
  ADD COLUMN attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN last_error text,
  ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();

-- What a partner calls a product: their GTIN (maybe of a case), or their own article number, and how many of our units it is.
CREATE TABLE edi_product_xrefs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  partner_id uuid,
  kind       text NOT NULL CHECK (kind IN ('gtin','buyer_sku')),
  code       text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 35),
  product_id uuid NOT NULL,
  units_per  integer NOT NULL DEFAULT 1 CHECK (units_per BETWEEN 1 AND 100000),
  FOREIGN KEY (partner_id, tenant_id) REFERENCES edi_partners(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX edi_xref_unique ON edi_product_xrefs(tenant_id, COALESCE(partner_id, '00000000-0000-0000-0000-000000000000'::uuid), kind, code);

-- Request counters shared by every API instance (no tenant column: it is keyed by API key or address).
CREATE TABLE rate_hits (
  key          text NOT NULL,
  window_start bigint NOT NULL,
  n            integer NOT NULL,
  PRIMARY KEY (key, window_start)
);

-- An AS2 sender is identified by the AS2-From / AS2-To pair, which must be unique across companies so a request can be routed before it has a tenant.
CREATE UNIQUE INDEX edi_partners_as2_ids ON edi_partners((transport_config->>'as2From'), (transport_config->>'as2To')) WHERE transport = 'as2';
CREATE FUNCTION auth_edi_as2(p_from text, p_to text)
RETURNS TABLE (id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.tenant_id FROM edi_partners p
  WHERE p.transport = 'as2' AND p.active AND p.transport_config->>'as2From' = p_from AND p.transport_config->>'as2To' = p_to
$$;
REVOKE ALL ON FUNCTION auth_edi_as2(text, text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION auth_edi_as2(text, text) TO wms_app;
  END IF;
END $$;

-- Counters carry no company data (keys are random ids and addresses), so every session may use them; RLS stays on so nothing is left unguarded.
ALTER TABLE rate_hits ENABLE ROW LEVEL SECURITY;
CREATE POLICY open_counters ON rate_hits USING (true) WITH CHECK (true);
