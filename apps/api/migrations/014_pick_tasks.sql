-- Pick tasks: one per allocated order. Its lines are the order's reservations, so confirming a line records how many units were really taken.
ALTER TABLE reservations ADD COLUMN picked_qty integer NOT NULL DEFAULT 0;
ALTER TABLE reservations ADD CONSTRAINT reservations_picked_qty_range CHECK (picked_qty BETWEEN 0 AND quantity);
UPDATE reservations SET picked_qty = quantity WHERE picked;
CREATE TABLE pick_tasks (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  site_id       uuid NOT NULL,
  order_id      uuid NOT NULL,
  number        text NOT NULL,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','in_progress','paused','completed')),
  assignee_key  text,
  assignee_name text,
  cart          text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  started_at    timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (order_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  FOREIGN KEY (order_id, tenant_id) REFERENCES orders(id, tenant_id) ON DELETE CASCADE
);
-- Tasks for orders that were allocated before this migration.
INSERT INTO pick_tasks(tenant_id, site_id, order_id, number, status)
SELECT o.tenant_id, o.site_id, o.id, 'PICK-' || o.number, CASE WHEN o.status = 'picked' THEN 'completed' ELSE 'queued' END FROM orders o WHERE o.status IN ('allocated','picked');
