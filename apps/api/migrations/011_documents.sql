-- Uploaded documents (BOL, POD, certificates, photos). The bytes live in the database so backups cover them; the size cap keeps that sane.
CREATE TABLE documents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  number      text NOT NULL,
  name        text NOT NULL,
  mime        text NOT NULL,
  size        integer NOT NULL CHECK (size > 0 AND size <= 5242880),
  kind        text NOT NULL CHECK (kind IN ('BOL','POD','Invoice','Certificate','Photo','Other')),
  ref         text NOT NULL DEFAULT '',
  content     bytea NOT NULL,
  uploaded_by uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  CHECK (octet_length(content) = size)
);
CREATE INDEX documents_site ON documents(site_id, created_at DESC);
