-- Dock appointments (no double-booked door, enforced by the database) and quality inspections.
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE dock_appointments (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES tenants(id),
  site_id     uuid NOT NULL,
  number      text NOT NULL,
  door_id     uuid NOT NULL REFERENCES locations(id),
  direction   text NOT NULL CHECK (direction IN ('inbound','outbound')),
  carrier     text NOT NULL CHECK (length(trim(carrier)) > 0),
  ref         text,
  start_at    timestamptz NOT NULL,
  end_at      timestamptz NOT NULL,
  status      text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','checked_in','completed','cancelled','no_show')),
  created_by  uuid REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id),
  CHECK (end_at > start_at AND end_at - start_at <= interval '4 hours'),
  -- two live bookings can never overlap on the same door, even if two people book at the same instant
  CONSTRAINT dock_no_double_booking EXCLUDE USING gist (door_id WITH =, tstzrange(start_at, end_at) WITH &&) WHERE (status IN ('scheduled','checked_in'))
);

CREATE TABLE inspections (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES tenants(id),
  site_id       uuid NOT NULL,
  number        text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('qc','damage')),
  inventory_id  uuid NOT NULL REFERENCES inventory(id),
  lot_size      integer NOT NULL CHECK (lot_size > 0),
  sample_size   integer NOT NULL CHECK (sample_size > 0),
  accept_number integer NOT NULL CHECK (accept_number >= 0),
  defects       integer NOT NULL DEFAULT 0 CHECK (defects >= 0),
  critical      boolean NOT NULL DEFAULT false,
  notes         text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','passed','failed')),
  disposition   text CHECK (disposition IN ('release','quarantine','reject')),
  inspector     uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, number),
  FOREIGN KEY (site_id, tenant_id) REFERENCES sites(id, tenant_id)
);
-- A stock record has at most one open inspection.
CREATE UNIQUE INDEX inspections_one_pending ON inspections(inventory_id) WHERE status = 'pending';
