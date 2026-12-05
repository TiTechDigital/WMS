-- 3PL: who owns the stock, per-client terms (rates and allocation rules), storage billing, and customer-portal logins.
ALTER TABLE products ADD COLUMN owner text NOT NULL DEFAULT '';          -- the client that owns this product's stock; '' means the company's own
CREATE INDEX products_owner_idx ON products(tenant_id, owner) WHERE owner <> '';

-- Terms for one client. Any rate left empty falls back to the company's rate card.
CREATE TABLE client_terms (
  tenant_id            uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer             text NOT NULL,
  per_pick_line        numeric(10,4),
  per_unit             numeric(10,4),
  per_carton           numeric(10,4),
  freight_markup_pct   numeric(6,2),
  tax_pct              numeric(6,2),
  minimum_charge       numeric(10,2),
  storage_per_pallet_day numeric(10,4),
  storage_per_unit_day   numeric(10,4),
  min_shelf_life_days  integer NOT NULL DEFAULT 0 CHECK (min_shelf_life_days >= 0),  -- allocation never picks stock that expires sooner for this client
  updated_at           timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, customer)
);

ALTER TABLE billing_rate_cards ADD COLUMN storage_per_pallet_day numeric(10,4) NOT NULL DEFAULT 0;
ALTER TABLE billing_rate_cards ADD COLUMN storage_per_unit_day numeric(10,4) NOT NULL DEFAULT 0;

-- A customer-portal login sees only that client's stock, orders and invoices (and nothing else in the app).
ALTER TABLE users ADD COLUMN portal_customer text;
CREATE INDEX users_portal_idx ON users(tenant_id, portal_customer) WHERE portal_customer IS NOT NULL;

-- A day of stored goods is billed to a client once. Voiding the invoice frees its days.
CREATE TABLE invoice_storage_days (
  tenant_id  uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer   text NOT NULL,
  day        date NOT NULL,
  invoice_id uuid NOT NULL,
  PRIMARY KEY (tenant_id, customer, day),
  FOREIGN KEY (invoice_id, tenant_id) REFERENCES invoices(id, tenant_id) ON DELETE CASCADE
);
