-- Remote management of handhelds: settings an Admin pushes to a device, and a command it carries out on its next check-in.
ALTER TABLE devices ADD COLUMN config jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE devices ADD COLUMN command text CHECK (command IS NULL OR command IN ('reload','signout','wipe'));
ALTER TABLE devices ADD COLUMN command_at timestamptz;
