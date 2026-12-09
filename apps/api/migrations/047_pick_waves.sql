-- Wave, batch and zone picking, and the put-wall.
-- A wave groups several allocated orders so they are picked together: one aggregated pick list by location instead of one walk per order.
-- kind 'batch': whoever picks a line splits the units between the orders by itself and each order is picked once its units are taken.
-- kind 'putwall': the units are picked into one tote, then sorted at the put-wall (one slot per order); an order is picked once its slot is complete.
CREATE TABLE pick_waves (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  site_id      uuid NOT NULL,
  number       text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('batch','putwall')),
  status       text NOT NULL DEFAULT 'open' CHECK (status IN ('open','completed','cancelled')),
  created_by   uuid,
  created_at   timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
-- Zone picking: each zone of a wave can be taken by one picker, so several people work the same wave without meeting in the same aisle.
CREATE TABLE pick_wave_zones (
  tenant_id     uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wave_id       uuid NOT NULL,
  zone          text NOT NULL,
  assignee_key  text NOT NULL,
  assignee_name text NOT NULL,
  claimed_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wave_id, zone),
  FOREIGN KEY (wave_id, tenant_id) REFERENCES pick_waves(id, tenant_id) ON DELETE CASCADE
);
ALTER TABLE pick_tasks ADD COLUMN wave_id uuid;
ALTER TABLE pick_tasks ADD COLUMN wall_slot integer;
ALTER TABLE pick_tasks ADD CONSTRAINT pick_tasks_wave_fk FOREIGN KEY (wave_id, tenant_id) REFERENCES pick_waves(id, tenant_id);
CREATE INDEX pick_tasks_wave ON pick_tasks(wave_id) WHERE wave_id IS NOT NULL;
-- Units already put into the order's slot at the put-wall (never more than were picked).
ALTER TABLE reservations ADD COLUMN sorted_qty integer NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD CONSTRAINT reservations_sorted_qty_range CHECK (sorted_qty BETWEEN 0 AND picked_qty);
