import { audit } from "../audit.js";
import type { Tx } from "../db.js";
import { conflict, HttpError } from "../errors.js";
import { emit } from "./automation.js";

export interface IntakeLine { sku?: string; gtin?: string; quantity: number }
export interface Source { tenantId: string; userId?: string | null; label: string }

/** Finds the product of each line by SKU, falling back to barcode (GTIN), and refuses anything unknown or owned by another client. */
async function resolveProducts(tx: Tx, tenantId: string, lines: IntakeLine[], customer: string | null) {
  const skus = lines.map((l) => l.sku).filter((s): s is string => !!s);
  const gtins = lines.map((l) => l.gtin).filter((s): s is string => !!s);
  const rows = (await tx.query<{ id: string; sku: string; barcode: string | null; owner: string }>(
    "SELECT id, sku, barcode, owner FROM products WHERE tenant_id = $1 AND status <> 'discontinued' AND (sku = ANY($2::text[]) OR barcode = ANY($3::text[]))",
    [tenantId, skus, gtins])).rows;
  const bySku = new Map(rows.map((p) => [p.sku, p])), byGtin = new Map(rows.filter((p) => p.barcode).map((p) => [p.barcode!, p]));
  const merged = new Map<string, { id: string; quantity: number }>();
  for (const l of lines) {
    const p = (l.sku && bySku.get(l.sku)) || (l.gtin && byGtin.get(l.gtin)) || null;
    if (!p) throw new HttpError(422, "unknown_product", `No product with ${l.sku ? `SKU ${l.sku}` : `GTIN ${l.gtin}`}.`);
    if (customer !== null && p.owner !== "" && p.owner !== customer) throw new HttpError(422, "owned_by_other_client", `${p.sku} belongs to ${p.owner}, so it cannot go on an order for ${customer || "no client"}.`);
    const have = merged.get(p.id);
    if (have) have.quantity += l.quantity; else merged.set(p.id, { id: p.id, quantity: l.quantity });
  }
  return [...merged.values()];
}

export async function createOrder(tx: Tx, src: Source, o: { siteId: string; number: string; customer: string; carrier?: string; shipTo?: unknown; lines: IntakeLine[] }) {
  const site = await tx.query("SELECT 1 FROM sites WHERE id = $1 AND tenant_id = $2", [o.siteId, src.tenantId]);
  if (!site.rowCount) throw new HttpError(404, "not_found", "Site not found.");
  const products = await resolveProducts(tx, src.tenantId, o.lines, o.customer);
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
