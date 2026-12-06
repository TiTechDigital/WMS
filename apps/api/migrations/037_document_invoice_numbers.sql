ALTER TABLE tenants ADD COLUMN next_document_number bigint NOT NULL DEFAULT 10001;
ALTER TABLE tenants ADD COLUMN next_invoice_number bigint NOT NULL DEFAULT 10001;

UPDATE tenants t SET
  next_document_number = GREATEST(10001, (SELECT max(substring(number FROM '^DOC-([0-9]+)$')::bigint) + 1 FROM documents WHERE tenant_id = t.id)),
  next_invoice_number = GREATEST(10001, (SELECT max(substring(number FROM '^INV-([0-9]+)$')::bigint) + 1 FROM invoices WHERE tenant_id = t.id));
