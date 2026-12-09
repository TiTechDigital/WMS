-- Per-day opening hours (several ranges a day), closures and holidays, doors reserved for one direction, and alerts.
ALTER TABLE dock_settings
  ADD COLUMN day_hours jsonb,                                  -- {"1": [["08:00","12:00"],["13:00","18:00"]], ...}; null = use open_days/open_from/open_to
  ADD COLUMN notify_email text NOT NULL DEFAULT '',            -- the warehouse team: told about carrier bookings, cancellations, no-shows and detention
  ADD COLUMN alert_detention boolean NOT NULL DEFAULT true;
UPDATE dock_settings SET day_hours = (
  SELECT jsonb_object_agg(d::text, jsonb_build_array(jsonb_build_array(to_char(open_from, 'HH24:MI'), to_char(open_to, 'HH24:MI')))) FROM unnest(open_days) d
) WHERE day_hours IS NULL AND cardinality(open_days) > 0;
UPDATE dock_settings SET day_hours = '{}'::jsonb WHERE day_hours IS NULL;

CREATE TABLE dock_closures (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id),
  site_id   uuid NOT NULL,
  day       date NOT NULL,
  label     text NOT NULL DEFAULT '',
  from_time time,                                              -- both null = closed all day
  to_time   time,
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id) ON DELETE CASCADE,
  CHECK ((from_time IS NULL) = (to_time IS NULL) AND (from_time IS NULL OR to_time > from_time))
);
CREATE UNIQUE INDEX dock_closures_unique ON dock_closures(site_id, day, coalesce(from_time, '00:00'::time));

-- A door serves both directions unless it is listed here.
CREATE TABLE dock_doors (
  location_id uuid PRIMARY KEY REFERENCES locations(id) ON DELETE CASCADE,
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  direction   text NOT NULL CHECK (direction IN ('both','inbound','outbound')),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id) ON DELETE CASCADE
);

ALTER TABLE dock_appointments ADD COLUMN detention_alerted_at timestamptz;
