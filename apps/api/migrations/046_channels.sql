-- Sales channels: Shopify, WooCommerce, Amazon and eBay orders come in by themselves; available stock goes back out.
CREATE TABLE channel_accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id          uuid NOT NULL,
  kind             text NOT NULL CHECK (kind IN ('shopify','woocommerce','amazon','ebay')),
  name             text NOT NULL,
  active           boolean NOT NULL DEFAULT true,
  customer         text NOT NULL DEFAULT '',          -- the client name put on imported orders (3PL), empty for your own shop
  sync_orders      boolean NOT NULL DEFAULT true,
  sync_stock       boolean NOT NULL DEFAULT false,    -- off until the owner switches it on: it overwrites the stock shown in the shop
  config           jsonb NOT NULL DEFAULT '{}',
  credentials      text,
  orders_cursor    timestamptz,
  last_order_sync_at timestamptz,
  last_stock_sync_at timestamptz,
  last_error       text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, name),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
-- One row per order brought in: the same order is never imported twice.
CREATE TABLE channel_orders (
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL,
  external_id     text NOT NULL,
  external_number text NOT NULL,
  order_id        uuid NOT NULL,
  imported_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, external_id),
  FOREIGN KEY (account_id, tenant_id) REFERENCES channel_accounts(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id) ON DELETE CASCADE
);
-- An order that could not be brought in (unknown SKU, ...). It is tried again at every sync until it works or someone dismisses it.
CREATE TABLE channel_issues (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id      uuid NOT NULL,
  external_id     text NOT NULL,
  external_number text NOT NULL,
  message         text NOT NULL,
  payload         jsonb NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, external_id),
  FOREIGN KEY (account_id, tenant_id) REFERENCES channel_accounts(id, tenant_id) ON DELETE CASCADE
);
-- The quantity last sent for each product, so only changes are sent again.
CREATE TABLE channel_stock (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  account_id    uuid NOT NULL,
  product_id    uuid NOT NULL,
  last_quantity integer NOT NULL,
  pushed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, product_id),
  FOREIGN KEY (account_id, tenant_id) REFERENCES channel_accounts(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id) ON DELETE CASCADE
);
