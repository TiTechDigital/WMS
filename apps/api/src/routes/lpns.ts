import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bodyKey, once } from "../services/once.js";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { HttpError, notFound } from "../errors.js";
import { lpnId, palletQty, splitEvenly } from "@/lib/domain/lpn";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const PALLET_TYPES = ["pallet", "bulk", "cold"];

type Row = { id: string; number: string; location_id: string; product_id: string; lot: string; quantity: number; created_at: Date };

/** LPNs of a location+product can never add up to more than is on hand. If stock dropped (pick, adjustment), trim the newest first. Returns the effective quantities. */
function reconcile(lpns: Row[], onHand: Map<string, number>): Map<string, number> {
  const out = new Map(lpns.map((l) => [l.id, l.quantity]));
  const groups = new Map<string, Row[]>();
  for (const l of lpns) { const k = `${l.location_id}|${l.product_id}`; groups.set(k, [...(groups.get(k) ?? []), l]); }
  for (const [k, list] of groups) {
    let excess = list.reduce((s, l) => s + l.quantity, 0) - (onHand.get(k) ?? 0);
    for (const l of [...list].sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || b.number.localeCompare(a.number))) {
      if (excess <= 0) break;
      const cut = Math.min(l.quantity, excess);
      out.set(l.id, l.quantity - cut);
      excess -= cut;
    }
  }
  return out;
}

async function load(tx: Pick<Db, "query"> | Tx, tenantId: string, siteId: string, lock = false) {
  const lpns = (await tx.query(`SELECT id, number, location_id, product_id, lot, quantity, created_at FROM lpns WHERE tenant_id = $1 AND site_id = $2 ${lock ? "FOR UPDATE" : ""}`, [tenantId, siteId])).rows as Row[];
  const onHand = new Map<string, number>();
  for (const r of (await tx.query("SELECT location_id, product_id, sum(total)::int AS total FROM inventory WHERE tenant_id = $1 AND site_id = $2 GROUP BY 1,2", [tenantId, siteId])).rows) onHand.set(`${r.location_id}|${r.product_id}`, r.total);
  return { lpns, onHand, effective: reconcile(lpns, onHand) };
}

/** Write the trimmed quantities back, so a change always starts from LPNs that match the stock. */
async function settle(tx: Tx, lpns: Row[], effective: Map<string, number>) {
  for (const l of lpns) {
    const q = effective.get(l.id)!;
    if (q === l.quantity) continue;
    if (q <= 0) await tx.query("DELETE FROM lpns WHERE id = $1", [l.id]); else await tx.query("UPDATE lpns SET quantity = $2 WHERE id = $1", [l.id, q]);
    l.quantity = q;
  }
}

async function nextNumber(tx: Tx, tenantId: string): Promise<number> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`lpn:${tenantId}`]);
  const r = (await tx.query("SELECT coalesce(max(substring(number from 5)::int), 10000000) AS n FROM lpns WHERE tenant_id = $1", [tenantId])).rows[0];
  return r.n as number;
}

export function lpnRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/lpns", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { effective } = await load(db, u.tenantId, siteId);
    const { rows } = await db.query(
      `SELECT l.id, l.number, l.type, lo.code AS "locationCode", p.id AS "productId", p.sku, p.name AS "productName", l.lot, l.expires_at AS "expiresAt", l.created_at AS "createdAt"
         FROM lpns l JOIN locations lo ON lo.id = l.location_id JOIN products p ON p.id = l.product_id WHERE l.tenant_id = $1 AND l.site_id = $2 ORDER BY l.number`, [u.tenantId, siteId]);
    return { lpns: rows.map((r) => ({ ...r, quantity: effective.get(r.id) ?? 0 })).filter((r) => r.quantity > 0) };
  });

  /** Label the loose stock in pallet, bulk and cold locations: one LPN per pallet, splitting what is not yet covered. */
  app.post("/sites/:siteId/lpns/generate", async (req) => {
    const u = requirePermission(req, "lpn.manage");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const base = await nextNumber(tx, u.tenantId);
      const { lpns, effective } = await load(tx, u.tenantId, siteId, true);
      await settle(tx, lpns, effective);
      const covered = new Map<string, number>();
      for (const l of lpns) if ((effective.get(l.id) ?? 0) > 0) covered.set(`${l.location_id}|${l.product_id}|${l.lot}`, (covered.get(`${l.location_id}|${l.product_id}|${l.lot}`) ?? 0) + (effective.get(l.id) ?? 0));
      const inv = (await tx.query(
        `SELECT i.location_id, i.product_id, i.lot, i.expires_at, i.total, p.units_per_case FROM inventory i JOIN locations lo ON lo.id = i.location_id JOIN products p ON p.id = i.product_id
          WHERE i.tenant_id = $1 AND i.site_id = $2 AND i.total > 0 AND lo.type = ANY($3::text[]) ORDER BY lo.code, p.sku, i.lot`, [u.tenantId, siteId, PALLET_TYPES])).rows;
      let n = base, made = 0;
      for (const r of inv) {
        const loose = r.total - (covered.get(`${r.location_id}|${r.product_id}|${r.lot}`) ?? 0);
        for (const q of splitEvenly(loose, palletQty({ unitsPerCase: r.units_per_case }))) {
          await tx.query("INSERT INTO lpns(tenant_id, site_id, number, location_id, product_id, lot, expires_at, quantity) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [u.tenantId, siteId, lpnId(++n), r.location_id, r.product_id, r.lot, r.expires_at, q]);
          made++;
        }
      }
      if (made) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "lpn.generated", entity: siteId, details: { count: made } });
      return { created: made };
    }));
  });

  app.post("/sites/:siteId/lpns/:id/move", async (req) => {
    const u = requirePermission(req, "lpn.manage");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { locationId } = z.object({ locationId: Id }).parse(req.body);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const { lpns, effective } = await load(tx, u.tenantId, siteId, true);
      await settle(tx, lpns, effective);
      const l = lpns.find((x) => x.id === id);
      if (!l || l.quantity <= 0) throw notFound("LPN");
      if (l.location_id === locationId) throw new HttpError(409, "same_location", "LPN is already in that location.");
      const dest = (await tx.query("SELECT code, type, status, capacity FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [locationId, u.tenantId, siteId])).rows[0];
      if (!dest) throw notFound("Location");
      if (dest.status !== "active") throw new HttpError(409, "location_unavailable", `Location is ${dest.status}.`);
      if (dest.type === "dock") throw new HttpError(409, "location_unavailable", "Stock cannot be stored at a dock door.");
      const src = (await tx.query("SELECT expires_at, hold FROM inventory WHERE site_id = $1 AND product_id = $2 AND location_id = $3 AND lot = $4 AND tenant_id = $5 FOR UPDATE", [siteId, l.product_id, l.location_id, l.lot, u.tenantId])).rows[0];
      if (!src) throw new HttpError(409, "insufficient_stock", "There is no such stock to move.");
      if (src.hold) throw new HttpError(409, "stock_on_hold", "Stock on hold cannot be moved.");
      const there = (await tx.query("SELECT product_id, lot, total FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND location_id = $3 AND total > 0", [u.tenantId, siteId, locationId])).rows;
      if (dest.capacity > 0) {
        const room = dest.capacity - there.reduce((s, r) => s + r.total, 0);
        if (room < l.quantity) throw new HttpError(409, "no_room", `Only ${Math.max(0, room)} units of room at ${dest.code}.`);
      }
      const mix = there.find((r) => r.product_id === l.product_id && r.lot !== l.lot);
      if (mix) throw new HttpError(409, "lot_mixing", `${dest.code} already holds lot ${mix.lot} of this SKU. Lots cannot be mixed.`);
      const base = { tenantId: u.tenantId, siteId, productId: l.product_id, lot: l.lot, ref: "LPN move", actorUserId: u.id };
      await postMovement(tx, { ...base, locationId: l.location_id, delta: -l.quantity, reason: "LPN move out" });
      await postMovement(tx, { ...base, locationId, expiresAt: src.expires_at, delta: l.quantity, reason: "LPN move in" });
      await tx.query("UPDATE lpns SET location_id = $2 WHERE id = $1", [id, locationId]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "lpn.moved", entity: l.number, details: { to: dest.code, quantity: l.quantity } });
      return { number: l.number };
    }));
  });

  app.post("/sites/:siteId/lpns/:id/split", async (req) => {
    const u = requirePermission(req, "lpn.manage");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { quantity } = z.object({ quantity: z.number().int().min(1).max(10_000_000) }).parse(req.body);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const n = await nextNumber(tx, u.tenantId);
      const { lpns, effective } = await load(tx, u.tenantId, siteId, true);
      await settle(tx, lpns, effective);
      const l = lpns.find((x) => x.id === id);
      if (!l || l.quantity <= 0) throw notFound("LPN");
      if (quantity >= l.quantity) throw new HttpError(422, "invalid_quantity", `Enter fewer than the ${l.quantity} units on this LPN.`);
      await tx.query("UPDATE lpns SET quantity = quantity - $2 WHERE id = $1", [id, quantity]);
      const number = lpnId(n + 1);
      await tx.query("INSERT INTO lpns(tenant_id, site_id, number, type, location_id, product_id, lot, expires_at, quantity) SELECT tenant_id, site_id, $2, type, location_id, product_id, lot, expires_at, $3 FROM lpns WHERE id = $1", [id, number, quantity]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "lpn.split", entity: l.number, details: { quantity, created: number } });
      return { created: number };
    }));
  });

  app.post("/sites/:siteId/lpns/merge", async (req) => {
    const u = requirePermission(req, "lpn.manage");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { ids } = z.object({ ids: z.array(Id).min(2).max(50) }).parse(req.body);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const { lpns, effective } = await load(tx, u.tenantId, siteId, true);
      await settle(tx, lpns, effective);
      const chosen = ids.map((i) => lpns.find((l) => l.id === i && l.quantity > 0));
      if (chosen.some((c) => !c) || new Set(ids).size !== ids.length) throw notFound("LPN");
      const [first, ...rest] = chosen as Row[];
      if (!rest.every((l) => l.location_id === first.location_id && l.product_id === first.product_id && l.lot === first.lot)) throw new HttpError(422, "not_mergeable", "LPNs can only be merged when SKU, lot and location match.");
      const total = (chosen as Row[]).reduce((s, l) => s + l.quantity, 0);
      await tx.query("DELETE FROM lpns WHERE id = ANY($1::uuid[])", [rest.map((l) => l.id)]);
      await tx.query("UPDATE lpns SET quantity = $2 WHERE id = $1", [first.id, total]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "lpn.merged", entity: first.number, details: { merged: rest.map((l) => l.number), quantity: total } });
      return { number: first.number, quantity: total };
    }));
  });
}
