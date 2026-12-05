-- Per-company rules for the handheld flows, and what each handheld reports about itself when it checks in.
ALTER TABLE tenants ADD COLUMN handheld_rules jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE devices ADD COLUMN health jsonb;
