import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { bodyKey, once } from "../services/once.js";
import { emit } from "../services/automation.js";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { postMovement } from "../services/ledger.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
/** Receiving up to this much over the expected quantity is accepted; beyond it needs a new ASN line. */
export const OVER_RECEIPT = 0.1;

const NewInbound = z.object({
  number: z.string().trim().min(1).max(40),
  poNumber: z.string().trim().max(40).default(""),
  supplier: z.string().trim().max(120).default(""),
  expectedAt: z.coerce.date().optional(),
  lines: z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(500),
});
const Receive = z.object({
  idempotencyKey: z.string().min(8).max(80),
  lines: z.array(z.object({
    lineId: Id, locationId: Id, quantity: z.number().int().min(1).max(1_000_000),
    lot: z.string().trim().max(60).default(""), expiresAt: z.coerce.date().optional(),
  })).min(1).max(500),
});


type Receipt = z.infer<typeof Receive>;
/** Post the received lines to the ledger and move the ASN along. Call inside `withTx`. `posted` counts lines that were new (not replays of an earlier request). */
export async function receiveLines(tx: Tx, u: { tenantId: string; id: string }, siteId: string, id: string, b: Receipt) {
  const o = (await tx.query("SELECT id, number, status FROM inbound_orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
  if (!o) throw notFound("Inbound order");
  if (o.status === "cancelled" || o.status === "received") throw conflict("not_receivable", `This inbound order is ${o.status}.`);
  let posted = 0, replayed = 0;
  for (const l of b.lines) {
    const line = (await tx.query("SELECT id, product_id, expected_qty, received_qty FROM inbound_lines WHERE id = $1 AND inbound_id = $2 AND tenant_id = $3 FOR UPDATE", [l.lineId, id, u.tenantId])).rows[0];
    if (!line) throw notFound("Inbound line");
    const r = await postMovement(tx, { tenantId: u.tenantId, siteId, productId: line.product_id, locationId: l.locationId, lot: l.lot, expiresAt: l.expiresAt ?? null, delta: l.quantity, reason: "Receipt", ref: o.number, actorUserId: u.id, idempotencyKey: `${b.idempotencyKey}:${l.lineId}` });
    if (r.replayed) { replayed++; continue; }
    const next = line.received_qty + l.quantity;
    if (next > Math.floor(line.expected_qty * (1 + OVER_RECEIPT))) throw new HttpError(409, "over_receipt", `Received ${next} against ${line.expected_qty} expected: over the ${OVER_RECEIPT * 100}% tolerance.`);
    await tx.query("UPDATE inbound_lines SET received_qty = $2 WHERE id = $1", [line.id, next]);
    posted++;
  }
  const left = (await tx.query("SELECT count(*)::int AS n FROM inbound_lines WHERE inbound_id = $1 AND received_qty < expected_qty", [id])).rows[0].n;
  const status = left === 0 ? "received" : "receiving";
  await tx.query("UPDATE inbound_orders SET status = $2 WHERE id = $1", [id, status]);
  if (posted) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "inbound.received", entity: o.number, details: { lines: posted, status } });
  return { status, posted, replayed };
}

export function inboundRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/inbound", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT o.id, o.number, o.po_number AS "poNumber", o.supplier, o.status, o.expected_at AS "expectedAt",
              json_agg(json_build_object('id', l.id, 'productId', l.product_id, 'sku', p.sku, 'name', p.name, 'expected', l.expected_qty, 'received', l.received_qty) ORDER BY p.sku) AS lines
         FROM inbound_orders o JOIN inbound_lines l ON l.inbound_id = o.id JOIN products p ON p.id = l.product_id
        WHERE o.tenant_id = $1 AND o.site_id = $2 GROUP BY o.id ORDER BY o.created_at DESC LIMIT 200`,
      [u.tenantId, siteId]
    );
    return { inbound: rows };
  });

  app.post("/sites/:siteId/inbound", async (req, reply) => {
    const u = requirePermission(req, "inbound.receive");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = NewInbound.parse(req.body);
    const id = await withTx(db, (tx) => once(tx, u.tenantId, bodyKey(req.body), async () => {
      let o;
      try {
        o = await tx.query("INSERT INTO inbound_orders(tenant_id, site_id, number, po_number, supplier, expected_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, siteId, b.number, b.poNumber, b.supplier, b.expectedAt ?? null, u.id]);
      } catch (e) {
        if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "An inbound order with that number already exists.");
        throw e;
      }
      for (const l of b.lines) {
        const p = await tx.query("SELECT 1 FROM products WHERE id = $1 AND tenant_id = $2", [l.productId, u.tenantId]);
        if (!p.rowCount) throw notFound("Product");
        await tx.query("INSERT INTO inbound_lines(tenant_id, inbound_id, product_id, expected_qty) VALUES ($1,$2,$3,$4)", [u.tenantId, o.rows[0].id, l.productId, l.quantity]);
      }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "inbound.created", entity: b.number });
      await emit(tx, u.tenantId, "inbound.created", { inbound: b.number, supplier: b.supplier, source: "app" });
      return o.rows[0].id as string;
    }));
    return reply.code(201).send({ id });
  });

  app.post("/sites/:siteId/inbound/:id/receive", async (req, reply) => {
    const u = requirePermission(req, "inbound.receive");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const b = Receive.parse(req.body);
    const out = await withTx(db, (tx) => receiveLines(tx, u, siteId, id, b));
    return reply.send(out);
  });
}
