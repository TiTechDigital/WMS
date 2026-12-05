import type { InventoryRecord, Location, Lpn, Order, Product } from "@/types";
import { hasValidCheckDigit, parseGs1, type Gs1 } from "./gs1";

export type Scanned =
  | { kind: "product"; product: Product; gs1?: Gs1; lot?: string; expiry?: string; quantity?: number; badCheckDigit?: boolean }
  | { kind: "location"; location: Location }
  | { kind: "lpn"; lpn: Lpn }
  | { kind: "order"; order: Order }
  | { kind: "unknown"; raw: string };

const strip = (s: string) => s.replace(/^0+/, "");

/** Works out what a scanned string is: a product (SKU, EAN/UPC, GTIN, or GS1 with lot and expiry), a location, a pallet or an order. */
export function resolveScan(raw: string, d: { products: Product[]; locations: Location[]; lpns: Lpn[]; orders: Order[]; inventory?: InventoryRecord[] }): Scanned {
  const v = raw.trim();
  if (!v) return { kind: "unknown", raw };
  const up = v.toUpperCase();
  const loc = d.locations.find((l) => l.code.toUpperCase() === up);
  if (loc) return { kind: "location", location: loc };
  const lpn = d.lpns.find((l) => l.id.toUpperCase() === up);
  if (lpn) return { kind: "lpn", lpn };
  const order = d.orders.find((o) => o.id.toUpperCase() === up);
  if (order) return { kind: "order", order };
  const gs1 = parseGs1(v);
  const gtin = gs1?.gtin ?? (/^\d{8,14}$/.test(v) ? v : undefined);
  const prod = d.products.find((p) => p.sku.toUpperCase() === up) ?? (gtin ? d.products.find((p) => strip(p.barcode) === strip(gtin)) : undefined);
  if (prod) {
    const bad = gtin !== undefined && /^\d+$/.test(gtin) && !gs1 && !hasValidCheckDigit(gtin) ? true : undefined;
    return { kind: "product", product: prod, gs1: gs1 ?? undefined, lot: gs1?.lot, expiry: gs1?.expiry, quantity: gs1?.quantity, badCheckDigit: bad };
  }
  if (gs1?.sscc) {
    const byPallet = d.lpns.find((l) => l.id.endsWith(gs1.sscc!.slice(-8)));
    if (byPallet) return { kind: "lpn", lpn: byPallet };
  }
  return { kind: "unknown", raw };
}
