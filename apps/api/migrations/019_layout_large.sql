-- Floor plans for big warehouses: doors and columns as drawn shapes, and an optional background image (a scanned or CAD plan of the building).
ALTER TABLE layout_items DROP CONSTRAINT layout_items_kind_check;
ALTER TABLE layout_items ADD CONSTRAINT layout_items_kind_check CHECK (kind IN ('zone','rack','wall','label','door','column'));

ALTER TABLE site_layouts
  ADD COLUMN bg_mime    text,
  ADD COLUMN bg_data    bytea,
  ADD COLUMN bg_version integer NOT NULL DEFAULT 0,
  ADD COLUMN bg_x       numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN bg_y       numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN bg_w       numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN bg_h       numeric(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN bg_opacity numeric(3,2) NOT NULL DEFAULT 0.5 CHECK (bg_opacity BETWEEN 0.05 AND 1);
