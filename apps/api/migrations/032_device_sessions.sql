-- A session can be bound to the enrolled handheld it was opened on. Deleting the device deletes its sessions; revoking or re-enrolling
-- deletes them in the application (see routes/devices.ts).
ALTER TABLE sessions ADD COLUMN device_id uuid REFERENCES devices(id) ON DELETE CASCADE;
CREATE INDEX sessions_device_idx ON sessions(device_id) WHERE device_id IS NOT NULL;

-- Opt-in policy: Operators may only work from a session bound to an enrolled handheld. Off for every existing company.
ALTER TABLE tenants ADD COLUMN operators_need_device boolean NOT NULL DEFAULT false;
