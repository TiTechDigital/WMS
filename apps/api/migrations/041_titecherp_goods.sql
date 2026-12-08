-- Goods in sent by TiTechERP: each purchase receipt becomes one received inbound order, tied to its connection.
ALTER TABLE inbound_orders ADD COLUMN titecherp_connection_id uuid;
ALTER TABLE inbound_orders ADD COLUMN titecherp_payload_hash text;
ALTER TABLE inbound_orders ADD FOREIGN KEY (titecherp_connection_id, tenant_id)
  REFERENCES titecherp_connections(id, tenant_id);
