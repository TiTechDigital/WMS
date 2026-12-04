-- The floor plan: one drawing per site, made of zones, racks, walls and labels placed in metres.
-- A rack is a run of bays and levels; every bay/level slot can hold one location, which is how the stock appears on the plan.
CREATE TABLE site_layouts (
  site_id    uuid PRIMARY KEY,
  tenant_id  uuid NOT NULL REFERENCES tenants(id),
  width_m    numeric(7,2) NOT NULL DEFAULT 60  CHECK (width_m BETWEEN 5 AND 1000),
  height_m   numeric(7,2) NOT NULL DEFAULT 40  CHECK (height_m BETWEEN 5 AND 1000),
  grid_m     numeric(5,2) NOT NULL DEFAULT 0.5 CHECK (grid_m BETWEEN 0.1 AND 5),
  /** Bumped on every save; a save based on an older one is refused, so two people cannot overwrite each other unseen. */
  revision   integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
CREATE TABLE layout_items (
  id        uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  site_id   uuid NOT NULL,
  kind      text NOT NULL CHECK (kind IN ('zone','rack','wall','label')),
  x         numeric(8,2) NOT NULL CHECK (x >= 0),
  y         numeric(8,2) NOT NULL CHECK (y >= 0),
  w         numeric(8,2) NOT NULL CHECK (w > 0),
  h         numeric(8,2) NOT NULL CHECK (h > 0),
  label     text NOT NULL DEFAULT '',
  props     jsonb NOT NULL DEFAULT '{}',
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX layout_items_site ON layout_items(site_id);
-- Where a location sits: which rack, in which bay and at which level. Removing a rack from the plan leaves the locations in place, unplaced.
ALTER TABLE locations ADD COLUMN layout_item_id uuid REFERENCES layout_items(id) ON DELETE SET NULL;
ALTER TABLE locations ADD COLUMN bay integer CHECK (bay >= 1);
ALTER TABLE locations ADD COLUMN level integer CHECK (level >= 1);
ALTER TABLE locations ADD CONSTRAINT locations_placement_complete CHECK ((layout_item_id IS NULL) = (bay IS NULL) AND (bay IS NULL) = (level IS NULL));
CREATE UNIQUE INDEX locations_slot ON locations(layout_item_id, bay, level) WHERE layout_item_id IS NOT NULL;
