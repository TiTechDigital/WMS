import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { DESIGN_KINDS, SYMBOLOGIES, isDocKind, type Design } from "@/lib/design/types";
import { designError } from "@/lib/design/validate";
import { fromLegacy } from "@/lib/design/defaults";
import { validateBarcodeData } from "@/lib/design/barcode";
import type { LabelTemplate } from "@/lib/label-template";

const Id = z.string().uuid();
const Kind = z.enum([...DESIGN_KINDS, "barcode_format"] as unknown as [string, ...string[]]);
const MAX_DESIGNS_PER_KIND = 30;
const Name = z.string().trim().min(1).max(80);

/** A barcode format is a Design-shaped record with one barcode element, so storage and validation stay in one place. */
const FormatBody = z.object({ symbology: z.enum(SYMBOLOGIES as [string, ...string[]]), data: z.string().min(1).max(500), readable: z.boolean(), ec: z.enum(["L", "M", "Q", "H"]).optional(), description: z.string().max(200).optional() }).strict();

function checkDesign(kind: string, body: unknown): unknown {
  if (kind === "barcode_format") {
    const p = FormatBody.safeParse(body);
    if (!p.success) throw new HttpError(422, "bad_design", p.error.issues[0]?.message ?? "Invalid barcode format.");
    const m = validateBarcodeData(p.data.symbology as never, p.data.data);
    if (m) throw new HttpError(422, "bad_design", `Barcode: ${m}`);
    return p.data;
  }
  const err = designError(body);
  if (err) throw new HttpError(422, "bad_design", err);
  if ((body as Design).kind !== kind) throw new HttpError(422, "bad_design", "The design is for a different kind.");
  return body;
}

const nz = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function printDesignRoutes(app: FastifyInstance, db: Db) {
  app.get("/designs", async (req) => {
    const u = requireAuth(req);
    const { kind } = z.object({ kind: Kind.optional() }).parse(req.query);
    const rows = (await db.query(`SELECT id, kind, name, design, is_default AS "isDefault", updated_at AS "updatedAt" FROM print_designs WHERE tenant_id = $1 ${kind ? "AND kind = $2" : ""} ORDER BY kind, is_default DESC, name`, kind ? [u.tenantId, kind] : [u.tenantId])).rows;
    // A company that only has an old-style label design still gets it, converted, until it saves a new one.
    const legacy = (await db.query("SELECT kind, template FROM label_templates WHERE tenant_id = $1", [u.tenantId])).rows;
    const have = new Set(rows.filter((r) => r.isDefault).map((r) => r.kind));
    const extra = legacy.filter((l) => !have.has(l.kind) && (!kind || kind === l.kind)).map((l) => ({ id: `legacy-${l.kind}`, kind: l.kind, name: (l.template as LabelTemplate).name, design: fromLegacy(l.template as LabelTemplate), isDefault: true, legacy: true }));
    return { designs: [...rows, ...extra] };
  });

  app.post("/designs", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = z.object({ kind: Kind, name: Name, design: z.unknown(), isDefault: z.boolean().optional() }).parse(req.body);
    const design = checkDesign(b.kind, b.design);
    const id = await withTx(db, async (tx) => {
      const n = (await tx.query("SELECT count(*)::int AS n FROM print_designs WHERE tenant_id = $1 AND kind = $2", [u.tenantId, b.kind])).rows[0].n;
      if (n >= MAX_DESIGNS_PER_KIND) throw conflict("too_many", `At most ${MAX_DESIGNS_PER_KIND} designs of one kind.`);
      const first = n === 0;
      if (b.isDefault || first) await tx.query("UPDATE print_designs SET is_default = false WHERE tenant_id = $1 AND kind = $2 AND is_default", [u.tenantId, b.kind]);
      try {
        const r = await tx.query("INSERT INTO print_designs(tenant_id, kind, name, design, is_default, updated_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [u.tenantId, b.kind, b.name, JSON.stringify(design), !!b.isDefault || first, u.id]);
        return r.rows[0].id as string;
      } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A design with this name already exists."); throw e; }
    });
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "design.created", entity: id, details: { kind: b.kind, name: b.name } });
    reply.code(201);
    return { id };
  });

  app.put("/designs/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = z.object({ name: Name.optional(), design: z.unknown().optional() }).parse(req.body);
    const cur = (await db.query("SELECT kind FROM print_designs WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!cur) throw notFound("Design");
    const design = b.design === undefined ? undefined : checkDesign(cur.kind as string, b.design);
    try {
      await db.query("UPDATE print_designs SET name = COALESCE($3, name), design = COALESCE($4::jsonb, design), updated_by = $5, updated_at = now() WHERE id = $1 AND tenant_id = $2", [id, u.tenantId, b.name ?? null, design === undefined ? null : JSON.stringify(design), u.id]);
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate_name", "A design with this name already exists."); throw e; }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "design.saved", entity: id, details: { kind: cur.kind } });
    return { ok: true };
  });

  app.post("/designs/:id/default", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    await withTx(db, async (tx) => {
      const cur = (await tx.query("SELECT kind FROM print_designs WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
      if (!cur) throw notFound("Design");
      await tx.query("UPDATE print_designs SET is_default = false WHERE tenant_id = $1 AND kind = $2 AND is_default", [u.tenantId, cur.kind]);
      await tx.query("UPDATE print_designs SET is_default = true WHERE id = $1 AND tenant_id = $2", [id, u.tenantId]);
    });
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "design.default", entity: id, details: {} });
    return { ok: true };
  });

  app.post("/designs/:id/duplicate", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const out = await withTx(db, async (tx) => {
      const cur = (await tx.query("SELECT kind, name, design FROM print_designs WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
      if (!cur) throw notFound("Design");
      const n = (await tx.query("SELECT count(*)::int AS n FROM print_designs WHERE tenant_id = $1 AND kind = $2", [u.tenantId, cur.kind])).rows[0].n;
      if (n >= MAX_DESIGNS_PER_KIND) throw conflict("too_many", `At most ${MAX_DESIGNS_PER_KIND} designs of one kind.`);
      let name = `${cur.name} (copy)`.slice(0, 80);
      for (let i = 2; (await tx.query("SELECT 1 FROM print_designs WHERE tenant_id = $1 AND kind = $2 AND name = $3", [u.tenantId, cur.kind, name])).rowCount; i++) name = `${cur.name} (copy ${i})`.slice(0, 80);
      const design = cur.kind === "barcode_format" ? cur.design : { ...cur.design, name };
      return (await tx.query("INSERT INTO print_designs(tenant_id, kind, name, design, updated_by) VALUES ($1,$2,$3,$4,$5) RETURNING id", [u.tenantId, cur.kind, name, JSON.stringify(design), u.id])).rows[0].id as string;
    });
    reply.code(201);
    return { id: out };
  });

  app.delete("/designs/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    await withTx(db, async (tx) => {
      const cur = (await tx.query("DELETE FROM print_designs WHERE id = $1 AND tenant_id = $2 RETURNING kind, is_default", [id, u.tenantId])).rows[0];
      if (!cur) throw notFound("Design");
      // The newest remaining design takes over as the default, so printing never loses its layout.
      if (cur.is_default) await tx.query("UPDATE print_designs SET is_default = true WHERE id = (SELECT id FROM print_designs WHERE tenant_id = $1 AND kind = $2 ORDER BY updated_at DESC LIMIT 1)", [u.tenantId, cur.kind]);
    });
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "design.deleted", entity: id, details: {} });
    return { ok: true };
  });

  /**
   * Everything a packing slip or delivery note prints for one order: company, ship-to, carrier, parcels and lines.
   * `docNumber` is the shipment number when there is one, otherwise the order number.
   */
  app.get("/orders/:id/print-data", async (req) => {
    const u = requireAuth(req);
    const { id: ref } = z.object({ id: z.string().trim().min(1).max(60) }).parse(req.params);
    const o = (await db.query(`SELECT o.id, o.number, o.customer, o.status, o.carrier, o.ship_to AS "shipTo", o.created_at AS "createdAt", o.site_id AS "siteId", s.name AS "siteName", t.name AS company
      FROM orders o JOIN sites s ON s.id = o.site_id JOIN tenants t ON t.id = o.tenant_id WHERE (o.number = $1 OR o.id::text = $1) AND o.tenant_id = $2`, [ref, u.tenantId])).rows[0];
    if (!o) throw notFound("Order");
    requireSite(u, o.siteId);
    const id = o.id as string;
    const lines = (await db.query(`SELECT l.id, l.quantity, p.sku, p.name, p.barcode, p.uom,
        COALESCE((SELECT sum(r.quantity) FILTER (WHERE r.picked)::int FROM reservations r WHERE r.order_line_id = l.id), 0) AS picked,
        COALESCE((SELECT string_agg(DISTINCT NULLIF(i.lot, ''), ', ') FROM reservations r JOIN inventory i ON i.id = r.inventory_id WHERE r.order_line_id = l.id), '') AS lot,
        COALESCE((SELECT string_agg(DISTINCT loc.code, ', ') FROM reservations r JOIN inventory i ON i.id = r.inventory_id JOIN locations loc ON loc.id = i.location_id WHERE r.order_line_id = l.id), '') AS location
      FROM order_lines l JOIN products p ON p.id = l.product_id WHERE l.order_id = $1 ORDER BY p.sku, l.id`, [id])).rows;
    const sh = (await db.query(`SELECT s.id, s.number, s.carrier, s.service, s.created_at AS "createdAt",
        COALESCE((SELECT json_agg(json_build_object('tracking', c.tracking, 'weightKg', c.weight_kg) ORDER BY c.seq) FROM shipment_cartons c WHERE c.shipment_id = s.id), '[]') AS cartons
      FROM shipments s WHERE s.order_id = $1 AND s.tenant_id = $2 AND s.status = 'labelled' ORDER BY s.created_at DESC LIMIT 1`, [id, u.tenantId])).rows[0];
    const cartons = (sh?.cartons ?? []) as { tracking: string; weightKg: string | number }[];
    const a = (o.shipTo ?? {}) as Record<string, string>;
    const shipTo = [a.company, a.name, a.street1, a.street2, [a.postalCode, a.city, a.province].filter(Boolean).join(" "), a.country].filter(Boolean).join("\n");
    const shipped = o.status === "shipped";
    const rows = lines.map((l, i) => ({ line: i + 1, sku: l.sku, name: l.name, barcode: nz(l.barcode), quantity: l.quantity, shipped: shipped ? l.quantity : l.picked, uom: l.uom, lot: l.lot, location: l.location }));
    const day = (d: unknown) => new Date(d as string).toISOString().slice(0, 10);
    const fields = {
      company: o.company, site: o.siteName, order: o.number, reference: o.number, date: day(sh?.createdAt ?? o.createdAt), customer: o.customer || a.name || "", shipTo: shipTo || o.customer,
      carrier: sh?.carrier ?? o.carrier, service: sh?.service ?? "", tracking: cartons.map((c) => c.tracking).join(", "), parcels: String(cartons.length || ""),
      weightKg: cartons.length ? String(Math.round(cartons.reduce((s, c) => s + Number(c.weightKg), 0) * 1000) / 1000) : "", notes: "",
      docNumber: sh?.number ?? o.number, reason: "Vendita", incoterm: "", appearance: "", transportBy: sh?.carrier ?? o.carrier, transportDate: sh ? new Date(sh.createdAt).toISOString().slice(0, 16).replace("T", " ") : "",
      totalLines: String(rows.length), totalUnits: String(rows.reduce((s, r) => s + Number(r.shipped || r.quantity), 0)),
    };
    return { fields, rows };
  });
}
export { isDocKind };
