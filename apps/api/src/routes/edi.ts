import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { withTx, type Db, type Tx } from "../db.js";
import { buildDesadv, EdiError, parseInterchange, readOrders } from "../edi/edifact.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { requirePermission } from "../plugins/auth.js";
import { createOrder } from "../services/intake.js";
import type { Scope } from "../services/api-keys.js";

const Id = z.string().uuid();

interface Partner { id: string; name: string; partner_id: string; partner_qualifier: string; our_id: string; our_qualifier: string; site_id: string; customer: string; send_desadv: boolean; active: boolean }

/**
 * Receives one EDIFACT interchange for a company: checks the envelope, finds the trading partner by the UNB sender,
 * turns each ORDERS into an order, and keeps the raw text. All messages of the interchange succeed or none do.
 * The same interchange sent again is recognised and answered without creating anything twice.
 */
export async function ediInboundHandler(db: Db, tenantId: string, text: string, label: string) {
  let ic;
  try { ic = parseInterchange(text); } catch (e) { if (e instanceof EdiError) throw new HttpError(422, e.code, e.message); throw e; }
  const partner = (await db.query<Partner>("SELECT * FROM edi_partners WHERE tenant_id = $1 AND partner_id = $2", [tenantId, ic.sender])).rows[0];
  if (!partner) throw new HttpError(422, "unknown_partner", `No trading partner is set up with the id ${ic.sender}.`);
  if (!partner.active) throw new HttpError(403, "partner_off", `Trading partner ${partner.name} is switched off.`);
  if (ic.recipient !== partner.our_id) throw new HttpError(422, "wrong_recipient", `This interchange is addressed to ${ic.recipient}, not to ${partner.our_id}.`);
  if (!ic.messages.length) throw new HttpError(422, "edi_empty", "The interchange has no messages.");
  const unsupported = ic.messages.find((m) => m.type !== "ORDERS");
  if (unsupported) throw new HttpError(422, "edi_unsupported", `Message type ${unsupported.type || "(none)"} is not supported. Supported: ORDERS.`);

  const refs = ic.messages.map((m) => `${ic.reference}#${m.reference}`);
  const seen = await db.query("SELECT 1 FROM edi_messages WHERE tenant_id = $1 AND partner_id = $2 AND direction = 'in' AND message_type = 'ORDERS' AND interchange_ref = ANY($3::text[]) AND status <> 'error'", [tenantId, partner.id, refs]);
  if (seen.rowCount) return { duplicate: true, interchange: ic.reference, partner: partner.name, orders: [] as string[] };

  const orders: string[] = [];
  try {
    await withTx(db, async (tx) => {
      for (const [i, m] of ic.messages.entries()) {
        const o = readOrders(m.segments);
        await createOrder(tx, { tenantId, label }, {
          siteId: partner.site_id, number: o.number, customer: partner.customer || partner.name, carrier: "",
          shipTo: o.shipTo && o.shipTo.name && o.shipTo.street && o.shipTo.city && o.shipTo.postalCode && o.shipTo.country.length === 2
            ? { name: o.shipTo.name, street1: o.shipTo.street, city: o.shipTo.city, postalCode: o.shipTo.postalCode, country: o.shipTo.country.toUpperCase() } : undefined,
          lines: o.lines.map((l) => ({ gtin: l.gtin || undefined, sku: l.sku || undefined, quantity: l.quantity })),
        });
        orders.push(o.number);
        await tx.query(
          "INSERT INTO edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref, status, order_number, raw, processed_at) VALUES ($1,$2,'in','ORDERS',$3,'processed',$4,$5,now())",
          [tenantId, partner.id, refs[i], o.number, text]);
      }
      await audit(tx, { tenantId, action: "edi.received", entity: partner.name, details: { interchange: ic.reference, orders } });
    });
  } catch (e) {
    const message = e instanceof EdiError || e instanceof HttpError ? e.message : "The message could not be processed.";
    const code = e instanceof EdiError ? e.code : e instanceof HttpError ? e.code : "edi_failed";
    await db.query(
      "INSERT INTO edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref, status, raw, error) VALUES ($1,$2,'in','ORDERS',$3,'error',$4,$5)",
      [tenantId, partner.id, refs[0], text, message]).catch(() => undefined);
    if (e instanceof EdiError) throw new HttpError(422, code, message);
    throw e;
  }
  return { duplicate: false, interchange: ic.reference, partner: partner.name, orders };
}

/** When an order that came in by EDI ships, queues the despatch advice for its partner. Call inside the shipping transaction. */
export async function queueDesadv(tx: Tx, tenantId: string, orderNumber: string, shipped: { sku: string; quantity: number }[]) {
  const row = (await tx.query<Partner & { raw: string }>(
    `SELECT p.*, m.raw FROM edi_messages m JOIN edi_partners p ON p.id = m.partner_id
      WHERE m.tenant_id = $1 AND m.direction = 'in' AND m.message_type = 'ORDERS' AND m.status = 'processed' AND m.order_number = $2 ORDER BY m.created_at DESC LIMIT 1`, [tenantId, orderNumber])).rows[0];
  if (!row || !row.send_desadv || !row.active) return false;
  let order;
  try { order = readOrders(parseInterchange(row.raw).messages.find((m) => readOrders(m.segments).number === orderNumber)!.segments); } catch { return false; }
  const bySku = new Map<string, number>();
  for (const s of shipped) bySku.set(s.sku, (bySku.get(s.sku) ?? 0) + s.quantity);
  if (!bySku.size) return false;
  const gtins = new Map((await tx.query<{ sku: string; barcode: string | null }>("SELECT sku, barcode FROM products WHERE tenant_id = $1 AND sku = ANY($2::text[])", [tenantId, [...bySku.keys()]])).rows.map((p) => [p.sku, p.barcode ?? ""]));
  const ref = String(Date.now()).slice(-10);
  const text = buildDesadv({
    sender: { id: row.our_id, qualifier: row.our_qualifier }, recipient: { id: row.partner_id, qualifier: row.partner_qualifier },
    interchangeRef: ref, despatchNumber: orderNumber, orderNumber, at: new Date(),
    buyer: order.buyer, supplier: order.supplier || row.our_id, deliveryParty: order.deliveryParty,
    lines: [...bySku].map(([sku, quantity]) => ({ sku, gtin: gtins.get(sku) ?? "", quantity })),
  });
  await tx.query(
    "INSERT INTO edi_messages(tenant_id, partner_id, direction, message_type, interchange_ref, status, order_number, raw) VALUES ($1,$2,'out','DESADV',$3,'pending',$4,$5) ON CONFLICT DO NOTHING",
    [tenantId, row.id, ref, orderNumber, text]);
  return true;
}

/** Outbound messages a partner's own system (or a middleware) collects over HTTPS. Mounted inside the key-protected /v1 scope. */
export function ediOutboxRoutes(app: FastifyInstance, db: Db, need: (req: FastifyRequest, scope: Scope) => { tenantId: string; name: string }) {
  app.get("/v1/edi/outbox", async (req) => {
    const k = need(req, "edi:read");
    const q = z.object({ status: z.enum(["pending", "sent"]).default("pending"), limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const rows = (await db.query(
      `SELECT m.id, p.name AS partner, m.message_type AS type, m.interchange_ref AS reference, m.order_number AS "orderNumber", m.status, m.created_at AS "createdAt", m.raw AS content
         FROM edi_messages m JOIN edi_partners p ON p.id = m.partner_id WHERE m.tenant_id = $1 AND m.direction = 'out' AND m.status = $2 ORDER BY m.created_at LIMIT ${q.limit}`, [k.tenantId, q.status])).rows;
    return { data: rows };
  });
  app.post("/v1/edi/outbox/:id/ack", async (req) => {
    const k = need(req, "edi:write");
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("UPDATE edi_messages SET status = 'sent', processed_at = now() WHERE id = $1 AND tenant_id = $2 AND direction = 'out' RETURNING id", [id, k.tenantId]);
    if (!r.rowCount) throw notFound("Message");
    return { ok: true };
  });
}

const PartnerBody = z.object({
  name: z.string().trim().min(1).max(80),
  partnerId: z.string().trim().min(1).max(35), partnerQualifier: z.string().trim().max(4).default("14"),
  ourId: z.string().trim().min(1).max(35), ourQualifier: z.string().trim().max(4).default("14"),
  siteId: Id, customer: z.string().trim().max(120).default(""),
  sendDesadv: z.boolean().default(true), active: z.boolean().default(true),
}).strict();

/** Settings screen: trading partners, message log, and a place to paste or upload a message by hand. */
export function ediRoutes(app: FastifyInstance, db: Db) {
  const cols = `p.id, p.name, p.partner_id AS "partnerId", p.partner_qualifier AS "partnerQualifier", p.our_id AS "ourId", p.our_qualifier AS "ourQualifier", p.site_id AS "siteId", p.customer, p.send_desadv AS "sendDesadv", p.active`;
  app.get("/edi/partners", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { partners: (await db.query(`SELECT ${cols} FROM edi_partners p WHERE p.tenant_id = $1 ORDER BY p.name`, [u.tenantId])).rows };
  });
  const dup = (e: unknown) => {
    const err = e as { code?: string; constraint?: string };
    if (err.code === "23505") throw conflict("duplicate", err.constraint?.includes("partner_id") ? "Another partner already uses that id." : "A partner with that name already exists.");
    throw e;
  };
  app.post("/edi/partners", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = PartnerBody.parse(req.body);
    if (!u.siteIds.includes(b.siteId)) throw notFound("Site");
    try {
      const id = (await db.query("INSERT INTO edi_partners(tenant_id, name, partner_id, partner_qualifier, our_id, our_qualifier, site_id, customer, send_desadv, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
        [u.tenantId, b.name, b.partnerId, b.partnerQualifier, b.ourId, b.ourQualifier, b.siteId, b.customer, b.sendDesadv, b.active])).rows[0].id as string;
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.created", entity: b.name });
      return reply.code(201).send({ id });
    } catch (e) { return dup(e); }
  });
  app.put("/edi/partners/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = PartnerBody.parse(req.body);
    if (!u.siteIds.includes(b.siteId)) throw notFound("Site");
    try {
      const r = await db.query("UPDATE edi_partners SET name=$3, partner_id=$4, partner_qualifier=$5, our_id=$6, our_qualifier=$7, site_id=$8, customer=$9, send_desadv=$10, active=$11 WHERE id=$1 AND tenant_id=$2",
        [id, u.tenantId, b.name, b.partnerId, b.partnerQualifier, b.ourId, b.ourQualifier, b.siteId, b.customer, b.sendDesadv, b.active]);
      if (!r.rowCount) throw notFound("Partner");
    } catch (e) { return dup(e); }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.updated", entity: id });
    return { ok: true };
  });
  app.delete("/edi/partners/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    if (!(await db.query("DELETE FROM edi_partners WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rowCount) throw notFound("Partner");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.removed", entity: id });
    return { ok: true };
  });
  app.get("/edi/messages", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { messages: (await db.query(
      `SELECT m.id, p.name AS partner, m.direction, m.message_type AS type, m.interchange_ref AS reference, m.status, m.order_number AS "orderNumber", m.error, m.created_at AS "createdAt"
         FROM edi_messages m LEFT JOIN edi_partners p ON p.id = m.partner_id WHERE m.tenant_id = $1 ORDER BY m.created_at DESC LIMIT 100`, [u.tenantId])).rows };
  });
  app.get("/edi/messages/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const m = (await db.query("SELECT id, raw, error FROM edi_messages WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!m) throw notFound("Message");
    return m;
  });
  app.post("/edi/messages", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = z.object({ text: z.string().min(10).max(2_000_000) }).strict().parse(req.body);
    const r = await ediInboundHandler(db, u.tenantId, b.text, `upload:${u.email}`);
    return reply.code(r.duplicate ? 200 : 201).send(r);
  });
}
