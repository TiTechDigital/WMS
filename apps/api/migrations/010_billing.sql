-- Billing: one rate card per company, invoices built from shipped orders. An order can be on only one live invoice.
CREATE TABLE billing_rate_cards (
  tenant_id            uuid PRIMARY KEY REFERENCES tenants(id),
  per_pick_line        numeric(10,4) NOT NULL CHECK (per_pick_line >= 0),
  per_unit             numeric(10,4) NOT NULL CHECK (per_unit >= 0),
  per_carton           numeric(10,4) NOT NULL CHECK (per_carton >= 0),
  freight_markup_pct   numeric(6,2)  NOT NULL CHECK (freight_markup_pct BETWEEN 0 AND 100),
  tax_pct              numeric(6,2)  NOT NULL CHECK (tax_pct BETWEEN 0 AND 50),
  minimum_charge       numeric(10,2) NOT NULL CHECK (minimum_charge >= 0),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE invoices (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  number      text NOT NULL,
  customer    text NOT NULL,
  period_from date NOT NULL,
  period_to   date NOT NULL CHECK (period_to >= period_from),
  lines       jsonb NOT NULL,
  subtotal    numeric(12,2) NOT NULL CHECK (subtotal >= 0),
  tax         numeric(12,2) NOT NULL CHECK (tax >= 0),
  total       numeric(12,2) NOT NULL CHECK (total >= 0),
  status      text NOT NULL DEFAULT 'issued' CHECK (status IN ('issued','paid','void')),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id)
);
CREATE TABLE invoice_orders (
  invoice_id uuid NOT NULL,
  tenant_id  uuid NOT NULL,
  order_id   uuid NOT NULL,
  live       boolean NOT NULL DEFAULT true,
  PRIMARY KEY (invoice_id, order_id),
  FOREIGN KEY (invoice_id, tenant_id) REFERENCES invoices(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id)
);
CREATE UNIQUE INDEX invoice_orders_one_live ON invoice_orders(order_id) WHERE live;
