ALTER TABLE orders
  ADD COLUMN titecherp_payload_hash text,
  ADD COLUMN titecherp_shipped_lines jsonb;
