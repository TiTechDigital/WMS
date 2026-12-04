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
