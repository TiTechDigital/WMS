import { CATEGORIES, type HoldStatus, type InventoryRecord, type Location, type LocationStatus, type LocationType, type Product, type WarehouseId } from "@/types";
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
    dimensions: { length: 0, width: 0, height: 0 }, minStock: num(r.minStock), maxStock: num(r.maxStock), reorderQty: num(r.minStock),
    supplierId: "", unitCost: num(r.unitCost), unitPrice: num(r.unitPrice), storage: "ambient",
    status: status === "draft" || status === "discontinued" ? status : "active", createdAt: now, updatedAt: now,
  };
}

export function toLocation(r: Row, warehouseId: WarehouseId, occupied: number, now: string): Location {
  const code = str(r.code), parts = code.split("-");
  return {
    id: str(r.id), code, warehouseId, zone: parts[0] ?? "", aisle: parts[1] ?? "", rack: parts[2] ?? "", shelf: parts[3] ?? "", bin: parts[4] ?? "",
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

import type { InboundShipment, Order, OrderStatus } from "@/types";

/** The server has fewer order stages than the screens: a picked order is shown as ready to ship. */
const ORDER_STATUS: Record<string, OrderStatus> = { new: "new", allocated: "allocated", picked: "ready_to_ship", shipped: "shipped", cancelled: "cancelled" };

export function toOrder(r: Row, warehouseId: WarehouseId, now: string): Order {
  const status = ORDER_STATUS[str(r.status)] ?? "new";
  const picked = status === "ready_to_ship" || status === "shipped";
  const lines = (Array.isArray(r.lines) ? r.lines : []) as Row[];
  const created = r.createdAt ? new Date(str(r.createdAt)).toISOString() : now;
  return {
    id: str(r.number), warehouseId, customerId: "", customerName: str(r.customer), channel: "Manual", createdAt: created, requestedShipAt: created,
    shippedAt: r.shippedAt ? new Date(str(r.shippedAt)).toISOString() : undefined, priority: "normal", status,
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
