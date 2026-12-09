-- What slotting needs to know to keep stock where it fits: the size of a product, its storage class, the weight and volume a location can take,
-- and which transfers belong together (the two halves of a swap are completed as one).
ALTER TABLE products ADD COLUMN length_cm numeric(8,2) NOT NULL DEFAULT 0 CHECK (length_cm >= 0);
ALTER TABLE products ADD COLUMN width_cm  numeric(8,2) NOT NULL DEFAULT 0 CHECK (width_cm >= 0);
ALTER TABLE products ADD COLUMN height_cm numeric(8,2) NOT NULL DEFAULT 0 CHECK (height_cm >= 0);
ALTER TABLE products ADD COLUMN storage text NOT NULL DEFAULT 'ambient' CHECK (storage IN ('ambient','chilled','hazmat','high-value'));
-- 0 means no limit.
ALTER TABLE locations ADD COLUMN max_weight_kg numeric(10,2) NOT NULL DEFAULT 0 CHECK (max_weight_kg >= 0);
ALTER TABLE locations ADD COLUMN volume_m3 numeric(8,3) NOT NULL DEFAULT 0 CHECK (volume_m3 >= 0);
ALTER TABLE transfer_orders ADD COLUMN group_key text;
CREATE INDEX transfer_orders_group ON transfer_orders(tenant_id, group_key) WHERE group_key IS NOT NULL;
