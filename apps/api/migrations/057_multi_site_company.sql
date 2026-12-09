-- Transfers between two sites of one company: requested, shipped (stock leaves the source), received (stock enters the destination).
CREATE TABLE site_transfers (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  number       text NOT NULL,
  from_site_id uuid NOT NULL,
  to_site_id   uuid NOT NULL,
  status       text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','in_transit','received','cancelled')),
  reason       text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  carrier      text NOT NULL DEFAULT '' CHECK (char_length(carrier) <= 80),
  tracking     text NOT NULL DEFAULT '' CHECK (char_length(tracking) <= 80),
  requested_by uuid REFERENCES users(id),
  shipped_by   uuid REFERENCES users(id),
  received_by  uuid REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  shipped_at   timestamptz,
  received_at  timestamptz,
  cancelled_at timestamptz,
  UNIQUE (tenant_id, number),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (from_site_id, tenant_id) REFERENCES sites(id, tenant_id),
  FOREIGN KEY (to_site_id, tenant_id) REFERENCES sites(id, tenant_id),
  CHECK (from_site_id <> to_site_id)
);
CREATE INDEX site_transfers_from ON site_transfers(tenant_id, from_site_id, status);
CREATE INDEX site_transfers_to ON site_transfers(tenant_id, to_site_id, status);

CREATE TABLE site_transfer_lines (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id    uuid NOT NULL REFERENCES tenants(id),
  transfer_id  uuid NOT NULL,
  product_id   uuid NOT NULL,
  quantity     integer NOT NULL CHECK (quantity > 0),
  shipped_qty  integer NOT NULL DEFAULT 0 CHECK (shipped_qty >= 0),
  received_qty integer NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  damaged_qty  integer NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (transfer_id, tenant_id) REFERENCES site_transfers(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (product_id, tenant_id) REFERENCES products(id, tenant_id)
);
CREATE INDEX site_transfer_lines_transfer ON site_transfer_lines(transfer_id);

-- What actually left the source, lot by lot, so the destination gets the same lots and expiry dates (and a cancelled shipment goes back where it came from).
CREATE TABLE site_transfer_lots (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        uuid NOT NULL REFERENCES tenants(id),
  line_id          uuid NOT NULL,
  lot              text NOT NULL DEFAULT '',
  expires_at       timestamptz,
  quantity         integer NOT NULL CHECK (quantity > 0),
  from_location_id uuid NOT NULL REFERENCES locations(id),
  FOREIGN KEY (line_id, tenant_id) REFERENCES site_transfer_lines(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX site_transfer_lots_line ON site_transfer_lots(line_id);

-- One login for several companies. A person who works for more than one company has one account in each (each company owns its users);
-- this links them, after the person proved both passwords, so the app can switch between them without signing in again.
-- It holds no company data and is reachable only through the functions below: no company can read another's links directly.
CREATE TABLE account_links (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  group_id   uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX account_links_group ON account_links(group_id);
ALTER TABLE account_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY no_direct_access ON account_links USING (false) WITH CHECK (false);

CREATE FUNCTION link_accounts(p_a uuid, p_b uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE ga uuid; gb uuid; g uuid; ta uuid; tb uuid;
BEGIN
  SELECT tenant_id INTO ta FROM users WHERE id = p_a;
  SELECT tenant_id INTO tb FROM users WHERE id = p_b;
  IF ta IS NULL OR tb IS NULL OR ta = tb OR p_a = p_b THEN RAISE EXCEPTION 'cannot link these accounts' USING ERRCODE = '22023'; END IF;
  SELECT group_id INTO ga FROM account_links WHERE user_id = p_a;
  SELECT group_id INTO gb FROM account_links WHERE user_id = p_b;
  IF ga IS NOT NULL AND ga = gb THEN RETURN; END IF;
  g := COALESCE(ga, gb, gen_random_uuid());
  -- a person has one account per company inside a group
  IF EXISTS (
    SELECT 1 FROM (
      SELECT u.id, u.tenant_id FROM users u WHERE u.id IN (p_a, p_b)
      UNION
      SELECT u.id, u.tenant_id FROM account_links l JOIN users u ON u.id = l.user_id WHERE l.group_id IN (COALESCE(ga, g), COALESCE(gb, g))
    ) m GROUP BY m.tenant_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'one account per company' USING ERRCODE = '23505';
  END IF;
  UPDATE account_links SET group_id = g WHERE group_id IN (ga, gb);
  INSERT INTO account_links(user_id, group_id) VALUES (p_a, g), (p_b, g) ON CONFLICT (user_id) DO UPDATE SET group_id = g;
END $$;

-- The accounts of the same person (the asking account included), with what the switcher shows.
CREATE FUNCTION linked_accounts(p_user uuid)
RETURNS TABLE (user_id uuid, tenant_id uuid, slug text, company text, email text, name text, role text, active boolean, portal_customer text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.tenant_id, t.slug, t.name, u.email, u.name, u.role::text, u.active, u.portal_customer
    FROM account_links me JOIN account_links l ON l.group_id = me.group_id JOIN users u ON u.id = l.user_id JOIN tenants t ON t.id = u.tenant_id
   WHERE me.user_id = p_user
   ORDER BY t.name
$$;

-- The target account, only if it is linked to the asking one and may sign in.
CREATE FUNCTION auth_linked_user(p_from uuid, p_to uuid)
RETURNS TABLE (id uuid, tenant_id uuid, email text, portal_customer text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT u.id, u.tenant_id, u.email, u.portal_customer
    FROM account_links a JOIN account_links b ON b.group_id = a.group_id JOIN users u ON u.id = b.user_id
   WHERE a.user_id = p_from AND b.user_id = p_to AND a.user_id <> b.user_id AND u.active AND (u.locked_until IS NULL OR u.locked_until < now())
$$;

CREATE FUNCTION unlink_account(p_user uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g uuid;
BEGIN
  SELECT group_id INTO g FROM account_links WHERE user_id = p_user;
  IF g IS NULL THEN RETURN; END IF;
  DELETE FROM account_links WHERE user_id = p_user;
  IF (SELECT count(*) FROM account_links WHERE group_id = g) < 2 THEN DELETE FROM account_links WHERE group_id = g; END IF;
END $$;

REVOKE ALL ON FUNCTION link_accounts(uuid, uuid), linked_accounts(uuid), auth_linked_user(uuid, uuid), unlink_account(uuid) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'wms_app') THEN
    GRANT EXECUTE ON FUNCTION link_accounts(uuid, uuid), linked_accounts(uuid), auth_linked_user(uuid, uuid), unlink_account(uuid) TO wms_app;
  END IF;
END $$;
