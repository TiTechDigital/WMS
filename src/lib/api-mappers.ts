import { CATEGORIES, type HoldStatus, type Customer, type PickTask, type Lpn, type StoredDocument, type Invoice, type InventoryRecord, type RateCard, type Kit, type KitBuild, type SerialUnit, type Location, type LocationStatus, type LocationType, type Product, type WarehouseId } from "@/types";
import { stockStatus } from "@/data/warehouse";

type Row = Record<string, unknown>;
const str = (v: unknown, d = "") => (typeof v === "string" ? v : d);
const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
const HOLDS: HoldStatus[] = ["quarantine", "qc_hold", "damaged", "expired"];

/** Server products carry the core fields; the rest take neutral defaults until the API models them. */
export function toProduct(r: Row, now: string): Product {
  const status = str(r.status, "active");
  return {
    id: str(r.id), sku: str(r.sku), name: str(r.name), barcode: str(r.barcode), category: CATEGORIES[0], brand: "", description: "",
    uom: (str(r.uom, "EA") as Product["uom"]), unitsPerCase: num(r.unitsPerCase, 1), weightKg: num(r.weightKg),
    dimensions: { length: num(r.lengthCm), width: num(r.widthCm), height: num(r.heightCm) }, minStock: num(r.minStock), maxStock: num(r.maxStock), reorderQty: num(r.minStock),
    supplierId: "", unitCost: num(r.unitCost), unitPrice: num(r.unitPrice), storage: (["ambient", "chilled", "hazmat", "high-value"].includes(str(r.storage)) ? str(r.storage) : "ambient") as Product["storage"],
    status: status === "draft" || status === "discontinued" ? status : "active", createdAt: now, updatedAt: now,
  };
}

/** The zone code in a location name: SITE-ZONE-... (demo), SITE-DOCK-nn, or ZONEn-bay-level (racks drawn on the floor plan). */
export function zoneOfCode(code: string): string {
  let m: RegExpExecArray | null;
  if (/^[A-Z]+-DOCK-/.test(code)) return "DK";
  if ((m = /^[A-Z]+-([A-Z]+)-/.exec(code))) return m[1];
  if ((m = /^([A-Z]+)\d*-\d+-\d+$/.exec(code))) return m[1];
  return code.split("-")[0] ?? "";
}

export function toLocation(r: Row, warehouseId: WarehouseId, occupied: number, now: string): Location {
  const code = str(r.code), parts = code.split("-");
  return {
    id: str(r.id), code, warehouseId, zone: zoneOfCode(code), aisle: parts[1] ?? "", rack: parts[2] ?? "", shelf: parts[3] ?? "", bin: parts[4] ?? "",
    type: str(r.type, "pallet") as LocationType, capacity: num(r.capacity), occupied, status: str(r.status, "active") as LocationStatus, productIds: [], lastCountedAt: now,
  };
}

export function toInventory(r: Row, warehouseId: WarehouseId, product: Product | undefined, now: string): InventoryRecord {
  const total = num(r.total), reserved = num(r.reserved), hold = str(r.hold) as HoldStatus;
  return {
    id: str(r.id), warehouseId, productId: str(r.productId), sku: str(r.sku), productName: str(r.name), category: product?.category ?? CATEGORIES[0],
    locationId: str(r.locationId), locationCode: str(r.locationCode), lot: str(r.lot), expiresAt: r.expiresAt ? new Date(str(r.expiresAt)).toISOString() : undefined,
    hold: HOLDS.includes(hold) ? hold : undefined, available: Math.max(0, total - reserved), reserved, total,
    status: stockStatus(total, product?.minStock ?? 0, product?.maxStock ?? 0), updatedAt: now,
  };
}

/**
 * Minimum and maximum belong to the product, not to one location: a product kept in five places is low only
 * when the five together are below the minimum. Out of stock stays per row (nothing in that place).
 */
export function withProductStatus(rows: InventoryRecord[], products: Map<string, Product>): InventoryRecord[] {
  const total = new Map<string, number>();
  for (const r of rows) total.set(r.productId, (total.get(r.productId) ?? 0) + r.total);
  return rows.map((r) => {
    const p = products.get(r.productId);
    return { ...r, status: r.total <= 0 ? "out_of_stock" : stockStatus(total.get(r.productId) ?? r.total, p?.minStock ?? 0, p?.maxStock ?? 0) };
  });
}

import type { InboundShipment, Order, OrderStatus } from "@/types";

/** The server has fewer order stages than the screens: a picked order is shown as ready to ship. */
const ORDER_STATUS: Record<string, OrderStatus> = { new: "new", allocated: "allocated", picked: "ready_to_ship", shipped: "shipped", cancelled: "cancelled" };

export function toOrder(r: Row, warehouseId: WarehouseId, now: string): Order {
  const status = ORDER_STATUS[str(r.status)] ?? "new";
  const picked = status === "ready_to_ship" || status === "shipped";
  const lines = (Array.isArray(r.lines) ? r.lines : []) as Row[];
  const created = r.createdAt ? new Date(str(r.createdAt)).toISOString() : now;
  return {
    id: str(r.number), warehouseId, customerId: str(r.customer), customerName: str(r.customer), channel: "Manual", createdAt: created, requestedShipAt: created,
    shippedAt: r.shippedAt ? new Date(str(r.shippedAt)).toISOString() : undefined, priority: (["low", "normal", "high", "urgent"].includes(str(r.priority)) ? str(r.priority) : "normal") as Order["priority"], status,
    shippingAddress: { line1: "", city: "", state: "", postalCode: "", country: "" }, carrier: "", service: "",
    lines: lines.map((l) => ({ productId: str(l.productId), sku: str(l.sku), productName: str(l.name), locationCode: "", quantity: num(l.quantity), picked: picked ? num(l.quantity) : 0, packed: picked ? num(l.quantity) : 0, unitPrice: num(l.unitPrice) })),
    weightKg: 0, cartons: 0,
  };
}

const INBOUND_STATUS: Record<string, InboundShipment["status"]> = { expected: "expected", receiving: "receiving", received: "completed", cancelled: "expected" };

export function toInbound(r: Row, warehouseId: WarehouseId, now: string): InboundShipment {
  const lines = (Array.isArray(r.lines) ? r.lines : []) as Row[];
  const expectedAt = r.expectedAt ? new Date(str(r.expectedAt)).toISOString() : now;
  return {
    id: str(r.number), warehouseId, poNumber: str(r.poNumber), supplierId: "", supplierName: str(r.supplier), carrier: "", trackingNumber: "", expectedAt,
    status: INBOUND_STATUS[str(r.status)] ?? "expected", priority: "normal", pallets: 0,
    lines: lines.map((l) => ({ productId: str(l.productId), sku: str(l.sku), productName: str(l.name), expected: num(l.expected), received: num(l.received), damaged: 0 })),
  };
}

import type { AdjustmentReason, ReturnOrder, ReturnReason, StockAdjustment, StockTransfer } from "@/types";

const ADJUSTMENT_REASONS: AdjustmentReason[] = ["Cycle count", "Damaged goods", "Expired", "Found stock", "Shrinkage", "Data correction", "Return to stock"];
/** Server keeps one text: "<reason>" or "<reason> — <note>". */
export const packReason = (reason: string, note?: string) => (note?.trim() ? `${reason} — ${note.trim()}` : reason);
export const unpackReason = (text: string): { reason: AdjustmentReason; note?: string } => {
  const [head, ...rest] = text.split(" — ");
  const reason = ADJUSTMENT_REASONS.find((r) => r === head) ?? "Data correction";
  return { reason, note: reason === head ? rest.join(" — ") || undefined : text };
};
/** Screens show a short reference; the server id stays in `apiSession`. */
export const shortRef = (prefix: string, id: string) => `${prefix}-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;

export function toTransfer(r: Row, warehouseId: WarehouseId): StockTransfer {
  const lines = (Array.isArray(r.lines) ? r.lines : []) as Row[];
  return {
    id: str(r.number), warehouseId, type: str(r.type) === "replenishment" ? "replenishment" : "internal", fromLocation: str(r.fromCode), toLocation: str(r.toCode),
    lines: lines.map((l) => ({ productId: str(l.productId), sku: str(l.sku), productName: str(l.name), quantity: num(l.quantity) })),
    status: (["requested", "in_transit", "completed", "cancelled"].includes(str(r.status)) ? str(r.status) : "requested") as StockTransfer["status"],
    requestedBy: str(r.requestedBy), assignedTo: str(r.assignedTo) || undefined, createdAt: new Date(str(r.createdAt)).toISOString(),
    completedAt: r.completedAt ? new Date(str(r.completedAt)).toISOString() : undefined, reason: str(r.reason),
  };
}

export function toAdjustment(r: Row, warehouseId: WarehouseId): StockAdjustment {
  const before = num(r.systemQty);
  const after = r.kind === "count" ? num(r.countedQty) : before + num(r.delta);
  const { reason, note } = unpackReason(str(r.reason));
  return {
    id: shortRef("ADJ", str(r.id)), warehouseId, productId: str(r.productId), sku: str(r.sku), productName: str(r.name), locationCode: str(r.locationCode), before, after,
    reason: r.kind === "count" ? "Cycle count" : reason, note, requestedBy: str(r.requestedBy), approvedBy: str(r.decidedBy) || undefined,
    createdAt: new Date(str(r.createdAt)).toISOString(), status: (["pending", "approved", "rejected"].includes(str(r.status)) ? str(r.status) : "pending") as StockAdjustment["status"],
    valueImpact: Math.round((after - before) * num(r.unitCost) * 100) / 100,
  };
}

export function toReturn(r: Row, warehouseId: WarehouseId): ReturnOrder {
  const lines = (Array.isArray(r.lines) ? r.lines : []) as Row[];
  return {
    id: str(r.number), warehouseId, orderId: str(r.orderNumber), customerName: str(r.customer), reason: str(r.reason, "Defective") as ReturnReason,
    status: (["requested", "authorized", "rejected", "closed"].includes(str(r.status)) ? str(r.status) : "requested") as ReturnOrder["status"],
    lines: lines.map((l) => ({ productId: str(l.productId), sku: str(l.sku), productName: str(l.name), quantity: num(l.quantity), unitPrice: num(l.unitPrice), receivedQty: num(l.receivedQty), disposition: (str(l.disposition) || undefined) as ReturnOrder["lines"][number]["disposition"] })),
    createdAt: new Date(str(r.createdAt)).toISOString(), closedAt: r.closedAt ? new Date(str(r.closedAt)).toISOString() : undefined, receivedAt: r.closedAt ? new Date(str(r.closedAt)).toISOString() : undefined,
  };
}

import type { CycleCount } from "@/types";

export function toCycleCount(r: Row, warehouseId: WarehouseId): CycleCount {
  const lines = (Array.isArray(r.lines) ? r.lines : []) as Row[];
  const status = str(r.status);
  return {
    id: str(r.number), warehouseId, name: str(r.name), scope: str(r.scope, "Custom"),
    status: (["scheduled", "in_progress", "review", "completed", "cancelled"].includes(status) ? status : "scheduled") as CycleCount["status"],
    scheduledFor: r.scheduledFor ? new Date(str(r.scheduledFor)).toISOString() : new Date(str(r.createdAt)).toISOString(), createdBy: str(r.createdBy), assignedTo: str(r.countedBy) || undefined,
    createdAt: new Date(str(r.createdAt)).toISOString(), completedAt: r.completedAt ? new Date(str(r.completedAt)).toISOString() : undefined,
    lines: lines.map((l) => ({ inventoryId: str(l.inventoryId), productId: str(l.productId), sku: str(l.sku), productName: str(l.name), locationCode: str(l.locationCode), expected: num(l.expected), counted: l.counted === null || l.counted === undefined ? undefined : num(l.counted), unitCost: num(l.unitCost) })),
  };
}

import type { Shipment } from "@/types";

export function toShipment(r: Row, warehouseId: WarehouseId): Shipment {
  const cartons = (Array.isArray(r.cartons) ? r.cartons : []) as Row[];
  return {
    id: str(r.number), orderId: str(r.orderNumber), warehouseId, carrier: str(r.carrier), service: str(r.service), cost: num(r.cost), transitDays: num(r.transitDays),
    createdAt: new Date(str(r.createdAt)).toISOString(), createdBy: str(r.createdBy), status: str(r.status) === "voided" ? "voided" : "labelled",
    cartons: cartons.map((c) => ({
      seq: num(c.seq), cartonCode: str(c.cartonCode), weightKg: num(c.weightKg), tracking: str(c.tracking),
      items: ((Array.isArray(c.items) ? c.items : []) as Row[]).map((i) => ({ productId: str(i.productId), sku: str(i.sku), productName: str(i.productName), quantity: num(i.quantity) })),
    })),
  };
}

/** Carrier, service, tracking and parcel count live on the order in the screens; take them from its live labels. */
export function withShipments(orders: Order[], shipments: Shipment[]): Order[] {
  const live = new Map(shipments.filter((s) => s.status === "labelled").map((s) => [s.orderId, s]));
  return orders.map((o) => {
    const s = live.get(o.id);
    return s ? { ...o, carrier: s.carrier, service: s.service, trackingNumber: s.cartons[0]?.tracking, cartons: s.cartons.length, weightKg: Math.round(s.cartons.reduce((t, c) => t + c.weightKg, 0) * 100) / 100 } : o;
  });
}

import type { DockAppointment, Inspection } from "@/types";

export function toAppointment(r: Row, warehouseId: WarehouseId): DockAppointment {
  const status = str(r.status);
  return {
    id: str(r.number), warehouseId, door: str(r.door), direction: str(r.direction) === "outbound" ? "outbound" : "inbound", carrier: str(r.carrier), ref: str(r.ref) || undefined,
    start: new Date(str(r.start)).toISOString(), end: new Date(str(r.end)).toISOString(),
    status: (["scheduled", "checked_in", "completed", "cancelled", "no_show"].includes(status) ? status : "scheduled") as DockAppointment["status"],
  };
}

export function toInspection(r: Row, warehouseId: WarehouseId): Inspection {
  const status = str(r.status), disp = str(r.disposition);
  return {
    id: str(r.number), warehouseId, kind: str(r.kind) === "damage" ? "damage" : "qc", inventoryId: str(r.inventoryId), sku: str(r.sku), lot: str(r.lot), locationCode: str(r.locationCode),
    lotSize: num(r.lotSize), sampleSize: num(r.sampleSize), acceptNumber: num(r.acceptNumber), defects: num(r.defects), critical: r.critical === true, notes: str(r.notes) || undefined,
    status: (["pending", "passed", "failed"].includes(status) ? status : "pending") as Inspection["status"],
    disposition: (["release", "quarantine", "reject"].includes(disp) ? disp : undefined) as Inspection["disposition"], createdAt: new Date(str(r.createdAt)).toISOString(), inspector: str(r.inspector) || undefined,
  };
}

export function toSerial(r: Row, warehouseId: WarehouseId): SerialUnit {
  const st = str(r.status);
  const history = Array.isArray(r.history) ? (r.history as Row[]) : [];
  return {
    serial: str(r.serial), warehouseId, productId: str(r.productId), sku: str(r.sku), lot: str(r.lot) || undefined, locationCode: str(r.locationCode),
    status: (["in_stock", "shipped", "returned", "scrapped"].includes(st) ? st : "in_stock") as SerialUnit["status"], orderId: str(r.orderNumber) || undefined,
    history: history.map((h) => ({ at: new Date(str(h.at)).toISOString(), status: str(h.status) as SerialUnit["status"], by: str(h.by), ref: str(h.ref) || undefined })),
  };
}
export function toKit(r: Row): Kit {
  const comps = Array.isArray(r.components) ? (r.components as Row[]) : [];
  return { id: str(r.id), sku: str(r.sku), name: str(r.name), components: comps.map((c) => ({ productId: str(c.productId), sku: str(c.sku), quantity: num(c.quantity) })) };
}
export function toKitBuild(r: Row, warehouseId: WarehouseId): KitBuild {
  return { id: str(r.number), warehouseId, kitId: str(r.kitId), quantity: num(r.quantity), createdAt: new Date(str(r.createdAt)).toISOString(), by: str(r.by) };
}

export function toInvoice(r: Row): Invoice {
  const st = str(r.status);
  const lines = Array.isArray(r.lines) ? (r.lines as Row[]) : [];
  return {
    id: str(r.number), customerId: str(r.customer), customerName: str(r.customer), from: str(r.from), to: str(r.to),
    lines: lines.map((l) => ({ description: str(l.description), quantity: num(l.quantity), rate: num(l.rate), amount: num(l.amount) })),
    orderIds: Array.isArray(r.orderNumbers) ? (r.orderNumbers as unknown[]).map(String) : [], subtotal: num(r.subtotal), tax: num(r.tax), total: num(r.total),
    status: (["issued", "paid", "void"].includes(st) ? st : "issued") as Invoice["status"], createdAt: new Date(str(r.createdAt)).toISOString(),
  };
}
export function toRateCard(r: Row): RateCard {
  return { perPickLine: num(r.perPickLine), perUnit: num(r.perUnit), perCarton: num(r.perCarton), freightMarkupPct: num(r.freightMarkupPct), taxPct: num(r.taxPct), minimumCharge: num(r.minimumCharge), storagePerPalletDay: num(r.storagePerPalletDay), storagePerUnitDay: num(r.storagePerUnitDay) };
}
/** The server keeps the customer as the name on the order; billing groups by that name. */
export function customersFromOrders(orders: { customerName: string }[]): Customer[] {
  const names = [...new Set(orders.map((o) => o.customerName).filter(Boolean))].sort();
  return names.map((name) => ({
    id: name, code: name.slice(0, 8).toUpperCase(), name, type: "retail", contactName: "", email: "", phone: "", address: { line1: "", city: "", state: "", postalCode: "", country: "" },
    slaTier: "standard", ordersYtd: 0, revenueYtd: 0, onTimeDelivery: 0,
  } as unknown as Customer));
}

export function toDocument(r: Row, warehouseId: WarehouseId): StoredDocument {
  const kind = str(r.kind);
  return {
    id: str(r.number), warehouseId, name: str(r.name), mime: str(r.mime), size: num(r.size),
    kind: (["BOL", "POD", "Invoice", "Certificate", "Photo", "Other"].includes(kind) ? kind : "Other") as StoredDocument["kind"], ref: str(r.ref),
    url: `/api/documents/${str(r.id)}/file`, uploadedBy: str(r.uploadedBy), createdAt: new Date(str(r.createdAt)).toISOString(),
  };
}

/** Customers kept on the server first; any other name that appears on an order is added so it can still be invoiced. */
export function mergeCustomers(saved: Row[], fromOrders: Customer[]): Customer[] {
  const names = new Set(saved.map((c) => str(c.name)));
  return [...(saved as unknown as Customer[]), ...fromOrders.filter((c) => !names.has(c.name))];
}

export function toLpn(r: Row, warehouseId: WarehouseId): Lpn {
  const t = str(r.type);
  return {
    id: str(r.number), warehouseId, type: (["pallet", "case", "tote"].includes(t) ? t : "pallet") as Lpn["type"], locationCode: str(r.locationCode), productId: str(r.productId), sku: str(r.sku),
    productName: str(r.productName), lot: str(r.lot), expiresAt: r.expiresAt ? new Date(str(r.expiresAt)).toISOString() : undefined, quantity: num(r.quantity), createdAt: new Date(str(r.createdAt)).toISOString(),
  };
}

export function toPickTask(r: Row, warehouseId: WarehouseId): PickTask {
  const st = str(r.status);
  const lines = Array.isArray(r.lines) ? (r.lines as Row[]) : [];
  const created = new Date(str(r.createdAt)).toISOString();
  return {
    id: str(r.number), warehouseId, orderId: str(r.orderNumber), customerName: str(r.customer), type: "single", zone: "Pick", assigneeId: str(r.assigneeKey) || undefined, assigneeName: str(r.assigneeName) || undefined,
    priority: "normal", status: (["queued", "in_progress", "paused", "completed"].includes(st) ? st : "queued") as PickTask["status"], createdAt: created,
    startedAt: r.startedAt ? new Date(str(r.startedAt)).toISOString() : undefined, dueAt: new Date(new Date(created).getTime() + 4 * 3600_000).toISOString(), cart: str(r.cart) || undefined,
    lines: lines.map((l) => ({ sku: str(l.sku), productName: str(l.name), locationCode: str(l.location), quantity: num(l.quantity), picked: num(l.picked), uom: (str(l.uom, "EA") as PickTask["lines"][number]["uom"]) })),
  };
}
