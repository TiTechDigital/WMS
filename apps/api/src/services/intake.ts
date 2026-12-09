import { audit } from "../audit.js";
import type { Tx } from "../db.js";
import { conflict, HttpError } from "../errors.js";
import { emit } from "./automation.js";

export interface IntakeLine { sku?: string; gtin?: string; buyerSku?: string; quantity: number }
export interface Source { tenantId: string; userId?: string | null; label: string }
export interface Resolved { productId: string; sku: string; owner: string; barcode: string | null; unitsPer: number }

/**
 * Finds the product each line means. A partner's own codes win (their GTIN of a case, their article number), then the product's
 * barcode, then its SKU. `unitsPer` is how many of our units one ordered unit is (a case GTIN of 12 gives 12).
 */
export async function resolveLines(tx: Tx, tenantId: string, lines: IntakeLine[], partnerId: string | null): Promise<Resolved[]> {
  const gtins = lines.map((l) => l.gtin).filter((s): s is string => !!s), buyer = lines.map((l) => l.buyerSku).filter((s): s is string => !!s);
  const skus = lines.map((l) => l.sku).filter((s): s is string => !!s);
  const x = (await tx.query<{ kind: string; code: string; partner_id: string | null; product_id: string; units_per: number }>(
    "SELECT kind, code, partner_id, product_id, units_per FROM edi_product_xrefs WHERE tenant_id = $1 AND (partner_id IS NULL OR partner_id = $2) AND ((kind = 'gtin' AND code = ANY($3::text[])) OR (kind = 'buyer_sku' AND code = ANY($4::text[])))",
    [tenantId, partnerId, gtins, buyer])).rows;
  // A partner-specific entry beats a general one.
  const xref = new Map<string, { product_id: string; units_per: number }>();
  for (const r of x.sort((a, b) => Number(!!a.partner_id) - Number(!!b.partner_id))) xref.set(`${r.kind}:${r.code}`, r);
  const direct = (await tx.query<{ id: string; sku: string; barcode: string | null; owner: string }>(
    "SELECT id, sku, barcode, owner FROM products WHERE tenant_id = $1 AND status <> 'discontinued' AND (sku = ANY($2::text[]) OR barcode = ANY($3::text[]) OR id = ANY($4::uuid[]))",
    [tenantId, skus, gtins, x.map((r) => r.product_id)])).rows;
  const byId = new Map(direct.map((p) => [p.id, p])), bySku = new Map(direct.map((p) => [p.sku, p])), byGtin = new Map(direct.filter((p) => p.barcode).map((p) => [p.barcode!, p]));
  return lines.map((l) => {
    const hit = (l.gtin && xref.get(`gtin:${l.gtin}`)) || (l.buyerSku && xref.get(`buyer_sku:${l.buyerSku}`)) || null;
    const p = (hit && byId.get(hit.product_id)) || (l.gtin && byGtin.get(l.gtin)) || (l.sku && bySku.get(l.sku)) || null;
    if (!p) throw new HttpError(422, "unknown_product", `No product for ${[l.sku && `SKU ${l.sku}`, l.gtin && `GTIN ${l.gtin}`, l.buyerSku && `article ${l.buyerSku}`].filter(Boolean).join(" / ")}.`);
    return { productId: p.id, sku: p.sku, owner: p.owner, barcode: p.barcode, unitsPer: hit && byId.get(hit.product_id) ? hit.units_per : 1 };
  });
}

async function resolveProducts(tx: Tx, tenantId: string, lines: IntakeLine[], customer: string | null, partnerId: string | null = null) {
  const found = await resolveLines(tx, tenantId, lines, partnerId);
  const merged = new Map<string, { id: string; quantity: number }>();
  lines.forEach((l, i) => {
    const p = found[i];
    if (customer !== null && p.owner !== "" && p.owner !== customer) throw new HttpError(422, "owned_by_other_client", `${p.sku} belongs to ${p.owner}, so it cannot go on an order for ${customer || "no client"}.`);
    const have = merged.get(p.productId), q = l.quantity * p.unitsPer;
    if (have) have.quantity += q; else merged.set(p.productId, { id: p.productId, quantity: q });
  });
  return [...merged.values()];
}

export async function createOrder(tx: Tx, src: Source, o: { siteId: string; number: string; customer: string; carrier?: string; shipTo?: unknown; lines: IntakeLine[]; partnerId?: string | null }) {
  const site = await tx.query("SELECT 1 FROM sites WHERE id = $1 AND tenant_id = $2", [o.siteId, src.tenantId]);
  if (!site.rowCount) throw new HttpError(404, "not_found", "Site not found.");
  const products = await resolveProducts(tx, src.tenantId, o.lines, o.customer, o.partnerId ?? null);
  let id: string;
  try {
    id = (await tx.query(
      "INSERT INTO orders(tenant_id, site_id, number, customer, created_by, ship_to, carrier) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [src.tenantId, o.siteId, o.number, o.customer, src.userId ?? null, o.shipTo ? JSON.stringify(o.shipTo) : null, o.carrier ?? ""])).rows[0].id as string;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "An order with that number already exists.");
    throw e;
  }
  for (const p of products) await tx.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,$4)", [src.tenantId, id, p.id, p.quantity]);
  await audit(tx, { tenantId: src.tenantId, userId: src.userId, action: "order.created", entity: o.number, details: { source: src.label } });
  await emit(tx, src.tenantId, "order.created", { order: o.number, customer: o.customer, source: src.label });
  return id;
}

export async function createInbound(tx: Tx, src: Source, o: { siteId: string; number: string; poNumber: string; supplier: string; expectedAt?: Date | null; lines: IntakeLine[] }) {
  const site = await tx.query("SELECT 1 FROM sites WHERE id = $1 AND tenant_id = $2", [o.siteId, src.tenantId]);
  if (!site.rowCount) throw new HttpError(404, "not_found", "Site not found.");
  const products = await resolveProducts(tx, src.tenantId, o.lines, null);
  let id: string;
  try {
    id = (await tx.query(
      "INSERT INTO inbound_orders(tenant_id, site_id, number, po_number, supplier, expected_at, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [src.tenantId, o.siteId, o.number, o.poNumber, o.supplier, o.expectedAt ?? null, src.userId ?? null])).rows[0].id as string;
  } catch (e) {
    if ((e as { code?: string }).code === "23505") throw conflict("duplicate_number", "An inbound order with that number already exists.");
    throw e;
  }
  for (const p of products) await tx.query("INSERT INTO inbound_lines(tenant_id, inbound_id, product_id, expected_qty) VALUES ($1,$2,$3,$4)", [src.tenantId, id, p.id, p.quantity]);
  await audit(tx, { tenantId: src.tenantId, userId: src.userId, action: "inbound.created", entity: o.number, details: { source: src.label } });
  await emit(tx, src.tenantId, "inbound.created", { inbound: o.number, supplier: o.supplier, source: src.label });
  return id;
}
