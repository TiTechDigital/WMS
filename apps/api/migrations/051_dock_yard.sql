-- Yard and dock appointments: opening rules, carrier booking links, yard check-in and timings.
CREATE TABLE dock_settings (
  site_id        uuid PRIMARY KEY,
  tenant_id      uuid NOT NULL REFERENCES tenants(id),
  timezone       text NOT NULL DEFAULT 'Europe/Rome',
  open_days      integer[] NOT NULL DEFAULT '{1,2,3,4,5}',      -- ISO weekdays, 1 = Monday
  open_from      time NOT NULL DEFAULT '08:00',
  open_to        time NOT NULL DEFAULT '18:00',
  slot_minutes   integer NOT NULL DEFAULT 60 CHECK (slot_minutes BETWEEN 15 AND 240),
  lead_hours     integer NOT NULL DEFAULT 4 CHECK (lead_hours BETWEEN 0 AND 720),
  max_days_ahead integer NOT NULL DEFAULT 30 CHECK (max_days_ahead BETWEEN 1 AND 365),
  grace_minutes  integer NOT NULL DEFAULT 30 CHECK (grace_minutes BETWEEN 0 AND 600),   -- late by more than this = no-show
  free_minutes   integer NOT NULL DEFAULT 120 CHECK (free_minutes BETWEEN 0 AND 1440),  -- time on site before detention
  updated_at     timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id) ON DELETE CASCADE,
  CHECK (open_to > open_from)
);

-- A booking link a carrier or client uses without an account. The secret is stored hashed and shown once.
CREATE TABLE dock_links (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  label       text NOT NULL,
  carrier     text NOT NULL DEFAULT '',                          -- fixed carrier name; empty = the visitor types it
  direction   text NOT NULL DEFAULT 'both' CHECK (direction IN ('inbound','outbound','both')),
  secret_hash text NOT NULL,
  active      boolean NOT NULL DEFAULT true,
  max_open    integer NOT NULL DEFAULT 20 CHECK (max_open BETWEEN 1 AND 500),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  UNIQUE (id, tenant_id),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id) ON DELETE CASCADE
);

ALTER TABLE dock_appointments
  ADD COLUMN booked_by      text NOT NULL DEFAULT 'staff' CHECK (booked_by IN ('staff','carrier')),
  ADD COLUMN link_id        uuid REFERENCES dock_links(id) ON DELETE SET NULL,
  ADD COLUMN contact_name   text NOT NULL DEFAULT '',
  ADD COLUMN contact_email  text NOT NULL DEFAULT '',
  ADD COLUMN contact_phone  text NOT NULL DEFAULT '',
  ADD COLUMN plate          text NOT NULL DEFAULT '',
  ADD COLUMN driver         text NOT NULL DEFAULT '',
  ADD COLUMN trailer        text NOT NULL DEFAULT '',
  ADD COLUMN yard_spot      text NOT NULL DEFAULT '',
  ADD COLUMN pallets        integer NOT NULL DEFAULT 0 CHECK (pallets >= 0),
  ADD COLUMN notes          text NOT NULL DEFAULT '',
  ADD COLUMN inbound_id     uuid,
  ADD COLUMN cancel_hash    text,
  ADD COLUMN checked_in_at  timestamptz,
  ADD COLUMN docked_at      timestamptz,
  ADD COLUMN completed_at   timestamptz;
CREATE INDEX dock_appointments_site_start ON dock_appointments(site_id, start_at);

-- The public booking page proves itself with the link id and secret; this resolves the link (and so the company) before the request has one.
CREATE OR REPLACE FUNCTION auth_dock_link(p_id uuid)
RETURNS TABLE (id uuid, tenant_id uuid, site_id uuid, label text, carrier text, direction text, secret_hash text, active boolean, max_open integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT l.id, l.tenant_id, l.site_id, l.label, l.carrier, l.direction, l.secret_hash, l.active, l.max_open FROM dock_links l WHERE l.id = p_id
$$;
REVOKE ALL ON FUNCTION auth_dock_link(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN GRANT EXECUTE ON FUNCTION auth_dock_link(uuid) TO wms_app; END IF;
END $$;
