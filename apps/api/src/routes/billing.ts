import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { buildInvoice, DEFAULT_RATE_CARD, validateRateCard } from "@/lib/domain/billing";
import type { Order, RateCard, Shipment } from "@/types";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Card = z.object({ perPickLine: z.number(), perUnit: z.number(), perCarton: z.number(), freightMarkupPct: z.number(), taxPct: z.number(), minimumCharge: z.number() });

async function cardFor(db: Pick<Db, "query">, tenantId: string): Promise<RateCard> {
  const r = (await db.query(
    `SELECT per_pick_line::float8 AS "perPickLine", per_unit::float8 AS "perUnit", per_carton::float8 AS "perCarton", freight_markup_pct::float8 AS "freightMarkupPct", tax_pct::float8 AS "taxPct", minimum_charge::float8 AS "minimumCharge"
       FROM billing_rate_cards WHERE tenant_id = $1`, [tenantId])).rows[0];
  return r ?? DEFAULT_RATE_CARD;
}

export function billingRoutes(app: FastifyInstance, db: Db) {
  app.get("/billing/rate-card", async (req) => ({ rateCard: await cardFor(db, requireAuth(req).tenantId) }));

  app.put("/billing/rate-card", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const c = Card.parse(req.body);
    const errs = validateRateCard(c);
    if (errs.length) throw new HttpError(422, "invalid_rate_card", errs.join(" "));
    await withTx(db, async (tx) => {
      await tx.query(
        `INSERT INTO billing_rate_cards(tenant_id, per_pick_line, per_unit, per_carton, freight_markup_pct, tax_pct, minimum_charge) VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id) DO UPDATE SET per_pick_line = $2, per_unit = $3, per_carton = $4, freight_markup_pct = $5, tax_pct = $6, minimum_charge = $7, updated_at = now()`,
        [u.tenantId, c.perPickLine, c.perUnit, c.perCarton, c.freightMarkupPct, c.taxPct, c.minimumCharge]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "billing.rate_card_changed", entity: "rate-card" });
    });
    return { rateCard: c };
  });

  app.get("/invoices", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const { rows } = await db.query(
      `SELECT i.id, i.number, i.customer, to_char(i.period_from, 'YYYY-MM-DD') AS "from", to_char(i.period_to, 'YYYY-MM-DD') AS "to", i.lines, i.subtotal::float8 AS subtotal, i.tax::float8 AS tax, i.total::float8 AS total, i.status, i.created_at AS "createdAt",
              coalesce((SELECT json_agg(o.number ORDER BY o.number) FROM invoice_orders io JOIN orders o ON o.id = io.order_id WHERE io.invoice_id = i.id), '[]'::json) AS "orderNumbers"
         FROM invoices i WHERE i.tenant_id = $1 ORDER BY i.created_at DESC, i.number DESC LIMIT 500`, [u.tenantId]);
    return { invoices: rows };
  });

  /** Bill a customer for every order of theirs shipped in the period that is not already on a live invoice. The server works out the amounts. */
  app.post("/invoices", async (req, reply) => {
    const u = requirePermission(req, "billing.manage");
    const b = z.object({ customer: z.string().trim().min(1).max(200), from: Day, to: Day }).parse(req.body);
    if (b.to < b.from) throw new HttpError(422, "invalid_period", "The period end must not be before its start.");
    const out = await withTx(db, async (tx) => {
      await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`invoice:${u.tenantId}`]);
      const orows = (await tx.query(
        `SELECT o.id, o.number, o.shipped_at,
                (SELECT json_agg(l.quantity) FROM order_lines l WHERE l.order_id = o.id) AS qtys,
                (SELECT count(*)::int FROM shipment_cartons c JOIN shipments s ON s.id = c.shipment_id WHERE s.order_id = o.id AND s.status = 'labelled') AS cartons
           FROM orders o
          WHERE o.tenant_id = $1 AND o.customer = $2 AND o.status = 'shipped' AND o.shipped_at >= $3::date AND o.shipped_at < ($4::date + 1)
            AND NOT EXISTS (SELECT 1 FROM invoice_orders io WHERE io.order_id = o.id AND io.live)
          ORDER BY o.number`, [u.tenantId, b.customer, b.from, b.to])).rows;
      const orders = orows.map((r) => ({ id: r.id as string, lines: ((r.qtys ?? []) as number[]).map((q) => ({ quantity: q })), cartons: r.cartons as number })) as unknown as Order[];
      const ships = (await tx.query(
        `SELECT order_id AS "orderId", status, cost::float8 AS cost FROM shipments WHERE tenant_id = $1 AND order_id = ANY($2::uuid[])`, [u.tenantId, orows.map((r) => r.id)])).rows as unknown as Shipment[];
      const n = (await tx.query("SELECT count(*)::int AS n FROM invoices WHERE tenant_id = $1", [u.tenantId])).rows[0].n as number;
      const number = `INV-${10001 + n}`;
      const inv = buildInvoice({ id: b.customer, name: b.customer }, orders, ships, await cardFor(tx, u.tenantId), b.from, b.to, number, new Date().toISOString());
      if (!inv) throw new HttpError(422, "nothing_to_bill", "No shipped, unbilled orders in that period.");
      const id = (await tx.query(
        `INSERT INTO invoices(tenant_id, number, customer, period_from, period_to, lines, subtotal, tax, total, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [u.tenantId, number, b.customer, b.from, b.to, JSON.stringify(inv.lines), inv.subtotal, inv.tax, inv.total, u.id])).rows[0].id as string;
      for (const r of orows) await tx.query("INSERT INTO invoice_orders(invoice_id, tenant_id, order_id) VALUES ($1,$2,$3)", [id, u.tenantId, r.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "invoice.issued", entity: number, details: { customer: b.customer, total: inv.total, orders: orows.length } });
      return { id, number, total: inv.total };
    });
    return reply.code(201).send(out);
  });

  app.post("/invoices/:id/status", async (req) => {
    const u = requirePermission(req, "billing.manage");
    const { id } = z.object({ id: z.string().uuid() }).parse(req.params);
    const { status } = z.object({ status: z.enum(["paid", "void"]) }).parse(req.body);
    return withTx(db, async (tx) => {
      const inv = (await tx.query("SELECT number, status FROM invoices WHERE id = $1 AND tenant_id = $2 FOR UPDATE", [id, u.tenantId])).rows[0];
      if (!inv) throw notFound("Invoice");
      if (inv.status !== "issued") throw conflict("wrong_status", `A ${inv.status} invoice cannot become ${status}.`);
      await tx.query("UPDATE invoices SET status = $2 WHERE id = $1", [id, status]);
      if (status === "void") await tx.query("UPDATE invoice_orders SET live = false WHERE invoice_id = $1", [id]); // its orders can be billed again
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `invoice.${status}`, entity: inv.number });
      return { status };
    });
  });
}
