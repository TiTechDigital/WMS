import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { asHttp, createCarrierService, type CarrierService } from "../carriers/service.js";
import { adapterFor, CarrierError, type Address, type CreatedShipment, type ShipmentRequest, type TrackStatus } from "../carriers/index.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
export const AddressSchema = z.object({
  name: z.string().trim().min(1).max(80), company: z.string().trim().max(80).optional(), street1: z.string().trim().min(1).max(100), street2: z.string().trim().max(100).optional(),
  city: z.string().trim().min(1).max(60), postalCode: z.string().trim().min(1).max(20), province: z.string().trim().max(10).optional(),
  country: z.string().trim().length(2).transform((s) => s.toUpperCase()), phone: z.string().trim().max(30).optional(), email: z.string().trim().email().max(120).optional(),
});
const Items = z.array(z.object({ productId: Id, quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(200);
const Create = z.object({
  number: z.string().trim().min(1).max(40), orderId: Id,
  carrier: z.string().trim().min(1).max(60), service: z.string().trim().min(1).max(60),
  cost: z.number().min(0).max(1e6), transitDays: z.number().int().min(0).max(60),
  cartons: z.array(z.object({ cartonCode: z.string().trim().min(1).max(40), weightKg: z.number().min(0).max(1000), tracking: z.string().trim().min(6).max(60), items: Items })).min(1).max(100),
});
const LiveParcels = z.array(z.object({
  cartonCode: z.string().trim().min(1).max(40), weightKg: z.number().min(0.01).max(1000),
  lengthCm: z.number().min(1).max(400).optional(), widthCm: z.number().min(1).max(400).optional(), heightCm: z.number().min(1).max(400).optional(), items: Items,
})).min(1).max(100);
const Rates = z.object({ orderId: Id, parcels: LiveParcels, shipTo: AddressSchema.optional() });
const Live = z.object({ orderId: Id, accountId: Id, service: z.string().trim().min(1).max(60), parcels: LiveParcels, shipTo: AddressSchema.optional(), codAmount: z.number().min(0).max(100000).optional(), contents: z.string().trim().max(60).optional(), servicePoint: z.string().trim().min(1).max(40).optional() });

type Tx = Pick<Db, "query">;
interface PackedCarton { cartonCode: string; weightKg: number; items: { productId: string; quantity: number }[] }

/** What goes in boxes must match what was ordered: no product that is not on the order, no more than ordered. */
async function checkOrder(tx: Tx, tenantId: string, siteId: string, orderId: string, cartons: PackedCarton[], lock: boolean) {
  const o = (await tx.query(`SELECT id, number, status, customer, ship_to AS "shipTo" FROM orders WHERE id = $1 AND tenant_id = $2 AND site_id = $3${lock ? " FOR UPDATE" : ""}`, [orderId, tenantId, siteId])).rows[0];
  if (!o) throw notFound("Order");
  if (!["allocated", "picked"].includes(o.status)) throw conflict("wrong_status", `The order is ${o.status}; labels need it allocated or picked.`);
  const ordered = new Map<string, number>((await tx.query("SELECT product_id, sum(quantity)::int AS q FROM order_lines WHERE order_id = $1 GROUP BY product_id", [orderId])).rows.map((r) => [r.product_id, r.q]));
  const packed = new Map<string, number>();
  for (const c of cartons) for (const i of c.items) packed.set(i.productId, (packed.get(i.productId) ?? 0) + i.quantity);
  for (const [p, q] of packed) {
    if (!ordered.has(p)) throw new HttpError(422, "item_not_on_order", "A carton holds a product that is not on the order.");
    if (q > ordered.get(p)!) throw new HttpError(422, "over_packed", `More units are packed (${q}) than were ordered (${ordered.get(p)}).`);
  }
  return o as { id: string; number: string; status: string; customer: string; shipTo: Address | null };
}

interface Row { carrier: string; service: string; cost: number; transitDays: number; currency?: string; accountId?: string; carrierShipmentId?: string }
interface RowCarton { cartonCode: string; weightKg: number; tracking: string; items: PackedCarton["items"]; label?: { format: string; data: string } | null }
async function insertShipment(tx: Tx, u: { tenantId: string; id: string }, siteId: string, orderId: string, orderNumber: string, number: string, r: Row, cartons: RowCarton[]) {
  let s;
  try {
    s = await tx.query("INSERT INTO shipments(tenant_id, site_id, number, order_id, carrier, service, cost, transit_days, created_by, carrier_account_id, carrier_shipment_id, currency) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id",
      [u.tenantId, siteId, number, orderId, r.carrier, r.service, r.cost, r.transitDays, u.id, r.accountId ?? null, r.carrierShipmentId ?? null, r.currency ?? "EUR"]);
  } catch (e) {
    const c = e as { code?: string; constraint?: string };
    if (c.code === "23505" && c.constraint === "shipments_one_live_per_order") throw conflict("already_labelled", "This order already has labels; void them first.");
    if (c.code === "23505") throw conflict("duplicate_number", "A shipment with that number already exists.");
    throw e;
  }
  let seq = 1;
  for (const c of cartons) {
    try {
      await tx.query("INSERT INTO shipment_cartons(tenant_id, shipment_id, seq, carton_code, weight_kg, tracking, items, label_format, label_data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [u.tenantId, s.rows[0].id, seq++, c.cartonCode, c.weightKg, c.tracking, JSON.stringify(c.items), c.label?.format ?? null, c.label?.data ?? null]);
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw conflict("duplicate_tracking", "A tracking number is already in use.");
      throw e;
    }
  }
  await audit(tx as never, { tenantId: u.tenantId, userId: u.id, action: "shipment.labelled", entity: number, details: { order: orderNumber, cartons: cartons.length, carrier: r.carrier } });
  return s.rows[0].id as string;
}

const rank: Record<TrackStatus, number> = { created: 0, in_transit: 1, out_for_delivery: 2, exception: 3, returned: 3, delivered: 4 };
export const MIME: Record<string, string> = { pdf: "application/pdf", zpl: "text/plain; charset=utf-8", png: "image/png", gif: "image/gif", svg: "image/svg+xml" };
const stamp = () => `SHP-${new Date().toISOString().slice(2, 10).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;

export function shipmentRoutes(app: FastifyInstance, db: Db, carriers: CarrierService = createCarrierService()) {
  app.get("/sites/:siteId/shipments", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT s.id, s.number, o.number AS "orderNumber", s.carrier, s.service, s.cost, s.currency, s.transit_days AS "transitDays", s.status, s.created_at AS "createdAt", cu.name AS "createdBy",
              s.carrier_account_id AS "carrierAccountId", s.tracking_status AS "trackingStatus", s.tracking_checked_at AS "trackingCheckedAt",
              (SELECT json_agg(json_build_object('seq', c.seq, 'cartonCode', c.carton_code, 'weightKg', c.weight_kg, 'tracking', c.tracking, 'items', c.items, 'hasLabel', c.label_data IS NOT NULL, 'labelFormat', c.label_format) ORDER BY c.seq)
                 FROM shipment_cartons c WHERE c.shipment_id = s.id) AS cartons
         FROM shipments s JOIN orders o ON o.id = s.order_id LEFT JOIN users cu ON cu.id = s.created_by
        WHERE s.tenant_id = $1 AND s.site_id = $2 ORDER BY s.created_at DESC LIMIT 200`, [u.tenantId, siteId]);
    const accts = new Map((await db.query("SELECT id, kind, config FROM carrier_accounts WHERE tenant_id = $1", [u.tenantId])).rows.map((a) => [a.id, a]));
    for (const s of rows) {
      const a = s.carrierAccountId ? accts.get(s.carrierAccountId) : null;
      const ad = a ? adapterFor(a.kind) : undefined;
      for (const c of s.cartons ?? []) c.trackingUrl = ad && a ? ad.trackingUrl(a.config, c.tracking) : null;
    }
    return { shipments: rows };
  });

  // Manual labels (the carrier is not connected): the user typed the tracking numbers. Kept as it was.
  app.post("/sites/:siteId/shipments", async (req, reply) => {
    const u = requirePermission(req, "ship.label");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Create.parse(req.body);
    const id = await withTx(db, async (tx) => {
      const o = await checkOrder(tx, u.tenantId, siteId, b.orderId, b.cartons, true);
      return insertShipment(tx, u, siteId, b.orderId, o.number, b.number, { carrier: b.carrier, service: b.service, cost: b.cost, transitDays: b.transitDays }, b.cartons);
    });
    return reply.code(201).send({ id });
  });

  /** Live prices from every connected carrier at once. One carrier failing does not hide the others. */
  app.post("/sites/:siteId/carriers/rates", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Rates.parse(req.body);
    const { order, accounts } = await withTx(db, async (tx) => ({
      order: await checkOrder(tx, u.tenantId, siteId, b.orderId, b.parcels, false),
      accounts: (await tx.query("SELECT id FROM carrier_accounts WHERE tenant_id = $1 AND active AND review_status = 'approved' ORDER BY name", [u.tenantId])).rows as { id: string }[],
    }));
    const to = b.shipTo ?? order.shipTo;
    if (!to) throw new HttpError(422, "no_destination", "This order has no delivery address yet. Enter it to get prices.");
    if (b.shipTo && !order.shipTo) await db.query("UPDATE orders SET ship_to = $1 WHERE id = $2 AND tenant_id = $3", [JSON.stringify(b.shipTo), order.id, u.tenantId]);
    const results = await Promise.all(accounts.map(async ({ id }) => {
      try {
        const { adapter, ctx, row } = await carriers.account(db, u.tenantId, id);
        const from = (ctx.config.sender ?? {}) as Address;
        const rates = await adapter.rates(ctx, { reference: order.number, from, to, parcels: b.parcels.map((p) => ({ code: p.cartonCode, weightKg: p.weightKg, lengthCm: p.lengthCm, widthCm: p.widthCm, heightCm: p.heightCm })) });
        return { accountId: id, carrier: row.name, kind: row.kind, rates, error: null as string | null };
      } catch (e) {
        return { accountId: id, carrier: "", kind: "", rates: [], error: e instanceof CarrierError || e instanceof HttpError ? e.message : "This carrier did not answer." };
      }
    }));
    return { shipTo: to, results };
  });

  /** Pickup points near a postcode, for services that deliver to a point (Sendcloud). */
  app.post("/sites/:siteId/carriers/service-points", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ accountId: Id, carrier: z.string().trim().min(1).max(60), country: z.string().trim().length(2), postalCode: z.string().trim().min(2).max(12) }).parse(req.body);
    const { adapter, ctx } = await carriers.account(db, u.tenantId, b.accountId);
    if (!adapter.servicePoints) throw new HttpError(422, "no_service_points", "This carrier has no pickup-point search.");
    try { return { points: await adapter.servicePoints(ctx, { country: b.country, postalCode: b.postalCode, carrier: b.carrier }) }; } catch (e) { return asHttp(e); }
  });

  /** Buy the label from the carrier and record it. If we cannot save it after the carrier issued it, the label is cancelled again so nobody pays for a label we lost. */
  app.post("/sites/:siteId/shipments/live", async (req, reply) => {
    const u = requirePermission(req, "ship.label");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Live.parse(req.body);
    const order = await withTx(db, (tx) => checkOrder(tx, u.tenantId, siteId, b.orderId, b.parcels, false));
    const to = b.shipTo ?? order.shipTo;
    if (!to) throw new HttpError(422, "no_destination", "This order has no delivery address yet.");
    const { adapter, ctx, row } = await carriers.account(db, u.tenantId, b.accountId);
    if (!row.active) throw conflict("carrier_inactive", "This carrier account is switched off.");
    const reqBody: ShipmentRequest = { reference: order.number, from: (ctx.config.sender ?? {}) as Address, to, service: b.service, codAmount: b.codAmount, contents: b.contents, servicePoint: b.servicePoint,
      parcels: b.parcels.map((p) => ({ code: p.cartonCode, weightKg: p.weightKg, lengthCm: p.lengthCm, widthCm: p.widthCm, heightCm: p.heightCm })) };
    if (row.kind === "stokka") {
      const lim = (await db.query("SELECT credit_limit::float8 AS lim, (SELECT COALESCE(sum(price),0)::float8 FROM shipping_usage WHERE tenant_id = $1 AND invoiced_at IS NULL) AS owed FROM shipping_terms WHERE tenant_id = $1", [u.tenantId])).rows[0];
      if (lim && lim.owed >= lim.lim) throw new HttpError(402, "credit_limit", "The Stokka Shipping credit limit is reached. Please settle the open balance or ask Stokka to raise the limit.");
    }
    let created: CreatedShipment;
    try { created = await adapter.create(ctx, reqBody); } catch (e) { return asHttp(e); }
    const rates = await adapter.rates(ctx, reqBody).catch(() => []);
    const rate = rates.find((r) => r.service === b.service);
    try {
      let id: string | undefined;
      for (let attempt = 0; !id; attempt++) {
        try {
          id = await withTx(db, async (tx) => {
            await checkOrder(tx, u.tenantId, siteId, b.orderId, b.parcels, true);
            if (b.shipTo && !order.shipTo) await tx.query("UPDATE orders SET ship_to = $1 WHERE id = $2", [JSON.stringify(b.shipTo), b.orderId]);
            const sid = await insertShipment(tx, u, siteId, b.orderId, order.number, stamp(), { carrier: row.name, service: rate?.serviceName ?? b.service, cost: created.cost ?? rate?.cost ?? 0, transitDays: rate?.transitDays ?? 0, currency: created.currency, accountId: b.accountId, carrierShipmentId: created.carrierShipmentId },
              created.parcels.map((p, i) => ({ cartonCode: p.code, weightKg: b.parcels[i].weightKg, tracking: p.tracking, items: b.parcels[i].items, label: p.label })));
            if (created.providerCost !== undefined) await tx.query("INSERT INTO shipping_usage(tenant_id, shipment_id, kind, provider, description, cost, price, currency) VALUES ($1,$2,'label',$3,$4,$5,$6,$7)",
              [u.tenantId, sid, created.provider ?? "stokka", `${rate?.serviceName ?? b.service} · ${order.number}`, created.providerCost, created.cost ?? 0, created.currency]);
            return sid;
          });
        } catch (e) { if (!(e instanceof HttpError && e.code === "duplicate_number" && attempt < 2)) throw e; }
      }
      return reply.code(201).send({ id, carrierShipmentId: created.carrierShipmentId, trackings: created.parcels.map((p) => p.tracking) });
    } catch (e) {
      if (adapter.canVoid) await adapter.void(ctx, { carrierShipmentId: created.carrierShipmentId, trackings: created.parcels.map((p) => p.tracking), reference: order.number }).catch(() => undefined);
      throw e;
    }
  });

  /** The stored label of one carton, as the carrier made it (PDF, ZPL, image) so it can be reprinted any time. */
  app.get("/sites/:siteId/shipments/:id/label", async (req, reply) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { carton } = z.object({ carton: z.coerce.number().int().min(1).max(100).default(1) }).parse(req.query);
    const rows = (await db.query(`SELECT c.seq, c.label_format AS f, c.label_data AS d FROM shipment_cartons c JOIN shipments s ON s.id = c.shipment_id
      WHERE s.id = $1 AND s.tenant_id = $2 AND s.site_id = $3 ORDER BY c.seq`, [id, u.tenantId, siteId])).rows;
    if (!rows.length) throw notFound("Shipment");
    // A carrier that returns one document for the whole shipment keeps it on carton 1.
    const l = rows.find((r) => r.seq === carton && r.d) ?? rows.find((r) => r.d);
    if (!l) throw notFound("Label");
    return reply.header("Content-Type", MIME[l.f] ?? "application/octet-stream").header("Content-Disposition", `inline; filename="label-${id.slice(0, 8)}.${l.f}"`).header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff").send(Buffer.from(l.d, "base64"));
  });

  /** Asks the carrier where the parcels are and stores the events. */
  app.post("/sites/:siteId/shipments/:id/track", async (req) => {
    const u = requireAuth(req);
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const s = (await db.query("SELECT id, carrier_account_id AS \"accountId\", status FROM shipments WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [id, u.tenantId, siteId])).rows[0];
    if (!s) throw notFound("Shipment");
    if (!s.accountId) return { trackingStatus: "created", events: [], note: "This shipment was labelled by hand; there is no carrier connection to ask." };
    const { adapter, ctx } = await carriers.account(db, u.tenantId, s.accountId, true);
    const cartons = (await db.query("SELECT tracking FROM shipment_cartons WHERE shipment_id = $1 ORDER BY seq", [id])).rows as { tracking: string }[];
    const last: TrackStatus[] = [];
    try {
      for (const c of cartons) {
        const events = await adapter.track(ctx, c.tracking);
        for (const e of events) await db.query("INSERT INTO tracking_events(tenant_id, shipment_id, tracking, status, description, location, occurred_at) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING", [u.tenantId, id, c.tracking, e.status, e.description.slice(0, 200), e.location ?? null, e.occurredAt]);
        last.push(events.length ? events[events.length - 1].status : "created");
      }
    } catch (e) { return asHttp(e); }
    const status: TrackStatus = last.length && last.every((x) => x === "delivered") ? "delivered" : last.reduce<TrackStatus>((a, x) => (x !== "delivered" && rank[x] > rank[a] ? x : a), "created");
    await db.query("UPDATE shipments SET tracking_status = $1, tracking_checked_at = now() WHERE id = $2 AND tenant_id = $3", [status, id, u.tenantId]);
    const events = (await db.query(`SELECT tracking, status, description, location, occurred_at AS "occurredAt" FROM tracking_events WHERE shipment_id = $1 AND tenant_id = $2 ORDER BY occurred_at DESC LIMIT 200`, [id, u.tenantId])).rows;
    return { trackingStatus: status, events };
  });

  app.post("/sites/:siteId/shipments/:id/void", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { siteId, id } = Site.extend({ id: Id }).parse(req.params);
    requireSite(u, siteId);
    const { localOnly } = z.object({ localOnly: z.boolean().optional() }).parse(req.body ?? {});
    const s = (await db.query("SELECT s.number, s.status, s.carrier_account_id AS \"accountId\", s.carrier_shipment_id AS \"cid\", o.number AS \"orderNumber\", o.status AS order_status FROM shipments s JOIN orders o ON o.id = s.order_id WHERE s.id = $1 AND s.tenant_id = $2 AND s.site_id = $3", [id, u.tenantId, siteId])).rows[0];
    if (!s) throw notFound("Shipment");
    if (s.status !== "labelled") throw conflict("wrong_status", "These labels are already voided.");
    if (s.order_status === "shipped") throw conflict("already_shipped", "The order has shipped; labels cannot be voided.");
    let carrierNote: string | null = null;
    if (s.accountId && s.cid && !localOnly) {
      const { adapter, ctx } = await carriers.account(db, u.tenantId, s.accountId, true);
      if (adapter.canVoid) {
        const trackings = (await db.query("SELECT tracking FROM shipment_cartons WHERE shipment_id = $1 ORDER BY seq", [id])).rows.map((r) => r.tracking as string);
        try { await adapter.void(ctx, { carrierShipmentId: s.cid, trackings, reference: s.orderNumber }); } catch (e) { return asHttp(e); }
      } else if (adapter.kind !== "custom") carrierNote = `${adapter.label} cannot cancel labels through its API. The label is voided here; ask ${adapter.label} to cancel it if it must not be charged.`;
    }
    return withTx(db, async (tx) => {
      const r = await tx.query("UPDATE shipments SET status = 'voided' WHERE id = $1 AND tenant_id = $2 AND status = 'labelled' RETURNING id", [id, u.tenantId]);
      if (!r.rows.length) throw conflict("wrong_status", "These labels are already voided.");
      // Stokka Shipping: a cancelled label is credited back, once.
      if (!localOnly) await tx.query("INSERT INTO shipping_usage(tenant_id, shipment_id, kind, provider, description, cost, price, currency) SELECT tenant_id, shipment_id, 'refund', provider, 'Refund · ' || description, -cost, -price, currency FROM shipping_usage WHERE shipment_id = $1 AND tenant_id = $2 AND kind = 'label'", [id, u.tenantId]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "shipment.voided", entity: s.number });
      return { status: "voided", carrierNote };
    });
  });
}
