import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { emit } from "../services/automation.js";
import { bodyKey, once } from "../services/once.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Create = z.object({
  number: z.string().trim().min(1).max(40).optional(),
  fromSiteId: Id, toSiteId: Id,
  reason: z.string().trim().max(200).default(""), carrier: z.string().trim().max(80).default(""),
  lines: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(200),
});
const Ship = z.object({ carrier: z.string().trim().max(80).optional(), tracking: z.string().trim().max(80).optional() });
const Receive = z.object({
  lines: z.array(z.object({ lineId: Id, locationId: Id.optional(), received: z.number().int().min(0).max(1_000_000), damaged: z.number().int().min(0).max(1_000_000).default(0) })).min(1).max(200),
});

/** The next IST-000001 style number. Taken under a lock so two people creating at once never collide. */
async function nextNumber(tx: Tx, tenantId: string): Promise<string> {
  await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [`site-transfer-number:${tenantId}`]);
  const n = (await tx.query("SELECT COALESCE(max(substring(number FROM '^IST-(\\d+)$')::int), 0) + 1 AS n FROM site_transfers WHERE tenant_id = $1", [tenantId])).rows[0].n as number;
  return `IST-${String(n).padStart(6, "0")}`;
}

const LIST_SQL = `
  SELECT t.id, t.number, t.status, t.reason, t.carrier, t.tracking, t.created_at AS "createdAt", t.shipped_at AS "shippedAt", t.received_at AS "receivedAt", t.cancelled_at AS "cancelledAt",
         t.from_site_id AS "fromSiteId", fs.code AS "fromCode", fs.name AS "fromName", t.to_site_id AS "toSiteId", ts.code AS "toCode", ts.name AS "toName",
         ru.name AS "requestedBy", su.name AS "shippedBy", cu.name AS "receivedBy",
         (SELECT json_agg(json_build_object('id', l.id, 'productId', l.product_id, 'sku', p.sku, 'name', p.name, 'quantity', l.quantity, 'shipped', l.shipped_qty, 'received', l.received_qty, 'damaged', l.damaged_qty,
                  'missing', CASE WHEN t.status = 'received' THEN GREATEST(0, l.shipped_qty - l.received_qty - l.damaged_qty) ELSE 0 END,
                  'lots', (SELECT COALESCE(json_agg(json_build_object('lot', x.lot, 'expiresAt', x.expires_at, 'quantity', x.quantity) ORDER BY x.expires_at NULLS LAST, x.lot), '[]'::json) FROM site_transfer_lots x WHERE x.line_id = l.id)) ORDER BY p.sku)
            FROM site_transfer_lines l JOIN products p ON p.id = l.product_id WHERE l.transfer_id = t.id) AS lines
    FROM site_transfers t JOIN sites fs ON fs.id = t.from_site_id JOIN sites ts ON ts.id = t.to_site_id
    LEFT JOIN users ru ON ru.id = t.requested_by LEFT JOIN users su ON su.id = t.shipped_by LEFT JOIN users cu ON cu.id = t.received_by`;

export function siteTransferRoutes(app: FastifyInstance, db: Db) {
  /** Every site of the company, so a transfer can name a destination the person does not work in. */
  app.get("/site-transfers/destinations", async (req) => {
    const u = requireAuth(req);
    const { rows } = await db.query("SELECT id, code, name FROM sites WHERE tenant_id = $1 ORDER BY code", [u.tenantId]);
    return { sites: rows };
  });

  app.get("/site-transfers", async (req) => {
    const u = requireAuth(req);
    const q = z.object({ status: z.enum(["requested", "in_transit", "received", "cancelled"]).optional(), limit: z.coerce.number().int().min(1).max(500).default(200) }).parse(req.query);
    const { rows } = await db.query(
      `${LIST_SQL} WHERE t.tenant_id = $1 AND (t.from_site_id = ANY($2::uuid[]) OR t.to_site_id = ANY($2::uuid[])) AND ($3::text IS NULL OR t.status = $3)
        ORDER BY t.created_at DESC LIMIT $4`, [u.tenantId, u.siteIds, q.status ?? null, q.limit]);
    return { transfers: rows };
  });

  app.post("/site-transfers", async (req, reply) => {
    const u = requirePermission(req, "transfer.create");
    const b = Create.parse(req.body);
    requireSite(u, b.fromSiteId);
    if (b.fromSiteId === b.toSiteId) throw new HttpError(422, "same_site", "Choose a different destination site. To move stock inside one site use a normal transfer.");
    const out = await withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const to = await tx.query("SELECT 1 FROM sites WHERE id = $1 AND tenant_id = $2", [b.toSiteId, u.tenantId]);
      if (!to.rowCount) throw notFound("Destination site");
      const merged = new Map<string, number>();
      for (const l of b.lines) merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.quantity);
      for (const pid of merged.keys()) if (!(await tx.query("SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2", [pid, u.tenantId])).rowCount) throw notFound("Product");
      const number = b.number ?? (await nextNumber(tx, u.tenantId));
      let t;
      try {
        t = await tx.query("INSERT INTO site_transfers(tenant_id, number, from_site_id, to_site_id, reason, carrier, requested_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, number, b.fromSiteId, b.toSiteId, b.reason, b.carrier, u.id]);
      } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "A transfer with that number already exists."); throw e; }
      for (const [pid, qty] of merged) await tx.query("INSERT INTO site_transfer_lines(tenant_id, transfer_id, product_id, quantity) VALUES ($1,$2,$3,$4)", [u.tenantId, t.rows[0].id, pid, qty]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "site_transfer.requested", entity: number, details: { from: b.fromSiteId, to: b.toSiteId } });
      return { id: t.rows[0].id as string, number };
    }));
    return reply.code(201).send(out);
  });

  /** Stock leaves the source: earliest expiry first, never held or reserved units, all lines or none. Lots and expiry dates are kept for the destination. */
  app.post("/site-transfers/:id/ship", async (req) => {
    const u = requirePermission(req, "transfer.create");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Ship.parse(req.body ?? {});
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const t = (await tx.query("SELECT * FROM site_transfers WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [id, u.tenantId])).rows[0];
      if (!t) throw notFound("Transfer");
      requireSite(u, t.from_site_id);
      if (t.status !== "requested") throw conflict("wrong_status", `A ${t.status.replace("_", " ")} transfer cannot be shipped.`);
      const lines = (await tx.query("SELECT l.id, l.product_id, l.quantity, p.sku FROM site_transfer_lines l JOIN products p ON p.id = l.product_id WHERE l.transfer_id = $1 ORDER BY p.sku", [id])).rows;
      for (const l of lines) {
        const stock = (await tx.query(
          `SELECT id, location_id, lot, expires_at, total - reserved AS free FROM inventory
            WHERE tenant_id = $1 AND site_id = $2 AND product_id = $3 AND hold IS NULL AND total - reserved > 0
            ORDER BY expires_at NULLS LAST, lot, id FOR UPDATE`, [u.tenantId, t.from_site_id, l.product_id])).rows;
        let left = l.quantity;
        for (const r of stock) {
          if (left === 0) break;
          const take = Math.min(left, r.free);
          await postMovement(tx, { tenantId: u.tenantId, siteId: t.from_site_id, productId: l.product_id, locationId: r.location_id, lot: r.lot, delta: -take, reason: "Inter-site out", ref: t.number, actorUserId: u.id });
          await tx.query("INSERT INTO site_transfer_lots(tenant_id, line_id, lot, expires_at, quantity, from_location_id) VALUES ($1,$2,$3,$4,$5,$6)", [u.tenantId, l.id, r.lot, r.expires_at, take, r.location_id]);
          left -= take;
        }
        if (left > 0) throw new HttpError(409, "insufficient_stock", `${l.sku}: only ${l.quantity - left} of ${l.quantity} available to ship (held or reserved units cannot go).`);
        await tx.query("UPDATE site_transfer_lines SET shipped_qty = quantity WHERE id = $1", [l.id]);
      }
      await tx.query("UPDATE site_transfers SET status = 'in_transit', shipped_at = now(), shipped_by = $2, carrier = COALESCE($3, carrier), tracking = COALESCE($4, tracking) WHERE id = $1", [id, u.id, b.carrier ?? null, b.tracking ?? null]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "site_transfer.shipped", entity: t.number, details: { lines: lines.length } });
      await emit(tx, u.tenantId, "transfer.shipped", { transfer: t.number, fromSite: t.from_site_id, toSite: t.to_site_id });
      return { status: "in_transit" };
    }));
  });

  /** The destination books what arrived. Fewer units than shipped is recorded as a difference (missing or damaged), never silently absorbed. */
  app.post("/site-transfers/:id/receive", async (req) => {
    const u = requirePermission(req, "inbound.receive");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Receive.parse(req.body);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const t = (await tx.query("SELECT * FROM site_transfers WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [id, u.tenantId])).rows[0];
      if (!t) throw notFound("Transfer");
      requireSite(u, t.to_site_id);
      if (t.status !== "in_transit") throw conflict("wrong_status", `A ${t.status.replace("_", " ")} transfer cannot be received.`);
      const lines = (await tx.query("SELECT l.id, l.product_id, l.shipped_qty, p.sku FROM site_transfer_lines l JOIN products p ON p.id = l.product_id WHERE l.transfer_id = $1 ORDER BY p.sku", [id])).rows;
      const given = new Map(b.lines.map((l) => [l.lineId, l]));
      if (given.size !== b.lines.length || lines.some((l) => !given.has(l.id)) || b.lines.some((l) => !lines.some((x) => x.id === l.lineId))) throw new HttpError(422, "incomplete_receipt", "Every line of the transfer needs a received and damaged quantity.");
      let missing = 0, damaged = 0, received = 0;
      for (const l of lines) {
        const g = given.get(l.id)!;
        if (g.received + g.damaged > l.shipped_qty) throw new HttpError(422, "too_many", `${l.sku}: ${l.shipped_qty} were shipped; ${g.received + g.damaged} cannot have arrived.`);
        if (g.received > 0) {
          if (!g.locationId) throw new HttpError(422, "location_required", `${l.sku}: choose where the received units go.`);
          const loc = (await tx.query("SELECT status, type FROM locations WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [g.locationId, u.tenantId, t.to_site_id])).rows[0];
          if (!loc) throw notFound("Location");
          if (loc.status !== "active") throw new HttpError(409, "location_unavailable", `${l.sku}: that location is ${loc.status}.`);
          const lots = (await tx.query("SELECT lot, expires_at, quantity FROM site_transfer_lots WHERE line_id = $1 ORDER BY expires_at NULLS LAST, lot, id", [l.id])).rows;
          let left = g.received;
          for (const lot of lots) {
            if (left === 0) break;
            const take = Math.min(left, lot.quantity);
            await postMovement(tx, { tenantId: u.tenantId, siteId: t.to_site_id, productId: l.product_id, locationId: g.locationId, lot: lot.lot, expiresAt: lot.expires_at, delta: take, reason: "Inter-site in", ref: t.number, actorUserId: u.id });
            left -= take;
          }
        }
        await tx.query("UPDATE site_transfer_lines SET received_qty = $2, damaged_qty = $3 WHERE id = $1", [l.id, g.received, g.damaged]);
        received += g.received; damaged += g.damaged; missing += l.shipped_qty - g.received - g.damaged;
      }
      await tx.query("UPDATE site_transfers SET status = 'received', received_at = now(), received_by = $2 WHERE id = $1", [id, u.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "site_transfer.received", entity: t.number, details: { received, damaged, missing } });
      await emit(tx, u.tenantId, "transfer.received", { transfer: t.number, fromSite: t.from_site_id, toSite: t.to_site_id, received, damaged, missing });
      return { status: "received", received, damaged, missing };
    }));
  });

  /** Before it ships: nothing moves. In transit: the stock goes back to the shelves it was taken from. */
  app.post("/site-transfers/:id/cancel", async (req) => {
    const u = requirePermission(req, "transfer.create");
    const { id } = z.object({ id: Id }).parse(req.params);
    return withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      const t = (await tx.query("SELECT * FROM site_transfers WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [id, u.tenantId])).rows[0];
      if (!t) throw notFound("Transfer");
      requireSite(u, t.from_site_id);
      if (t.status !== "requested" && t.status !== "in_transit") throw conflict("wrong_status", `A ${t.status.replace("_", " ")} transfer cannot be cancelled.`);
      let returned = 0;
      if (t.status === "in_transit") {
        const lots = (await tx.query(
          `SELECT l.product_id, x.lot, x.expires_at, x.quantity, x.from_location_id FROM site_transfer_lots x JOIN site_transfer_lines l ON l.id = x.line_id WHERE l.transfer_id = $1 ORDER BY x.id`, [id])).rows;
        for (const x of lots) {
          await postMovement(tx, { tenantId: u.tenantId, siteId: t.from_site_id, productId: x.product_id, locationId: x.from_location_id, lot: x.lot, expiresAt: x.expires_at, delta: x.quantity, reason: "Inter-site return", ref: t.number, actorUserId: u.id });
          returned += x.quantity;
        }
      }
      await tx.query("UPDATE site_transfers SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "site_transfer.cancelled", entity: t.number, details: { returned } });
      return { status: "cancelled", returned };
    }));
  });
}
