import type { DesignKind, Row } from "./types";

/** Fields every design may use, filled in by the print step when it knows them. */
export const GLOBAL_FIELDS = ["company", "site", "today", "now", "page", "pages"];

export const KIND_FIELDS: Record<DesignKind, string[]> = {
  location: ["code"],
  lpn: ["id", "sku", "productName", "lot", "quantity", "uom", "expiresAt", "locationCode"],
  receipt: ["ref", "seq", "of", "supplier"],
  item: ["gtin14", "sku", "name", "serial"],
  packing_slip: ["order", "reference", "date", "customer", "shipTo", "carrier", "service", "tracking", "parcels", "weightKg", "notes", "totalUnits", "totalLines"],
  delivery_note: ["docNumber", "order", "reference", "date", "customer", "shipTo", "carrier", "tracking", "parcels", "weightKg", "reason", "incoterm", "appearance", "transportBy", "transportDate", "notes", "totalUnits", "totalLines"],
};
/** The columns a table can show: one value per line of the order. */
export const ROW_FIELDS: Record<"packing_slip" | "delivery_note", string[]> = {
  packing_slip: ["line", "sku", "name", "barcode", "quantity", "shipped", "uom", "lot", "location"],
  delivery_note: ["line", "sku", "name", "barcode", "quantity", "shipped", "uom", "lot"],
};

export const fieldsOf = (kind: DesignKind): string[] => [...KIND_FIELDS[kind], ...GLOBAL_FIELDS];

const ITEM = { gtin14: "00614141123452", sku: "AUT-12932", name: "Synthetic Motor Oil 5W-30 5L", serial: "42" };
const ROWS: Row[] = [
  { line: 1, sku: "AUT-12932", name: "Synthetic Motor Oil 5W-30 5L", barcode: "8001234567890", quantity: 24, shipped: 24, uom: "EA", lot: "L2640-4378", location: "A-04-04" },
  { line: 2, sku: "AUT-20418", name: "Brake Fluid DOT4 1L", barcode: "8001234567906", quantity: 12, shipped: 12, uom: "EA", lot: "L2711-0092", location: "A-05-01" },
  { line: 3, sku: "FIL-00871", name: "Oil Filter, spin-on", barcode: "8001234567913", quantity: 36, shipped: 30, uom: "EA", lot: "", location: "B-01-02" },
];
const DOC = { company: "Stokka Logistics S.r.l.", site: "Novara", order: "SO-10428", reference: "PO-77120", date: "2026-12-09", customer: "Officine Rossi S.p.A.", shipTo: "Officine Rossi S.p.A.\nVia Roma 12\n28100 Novara NO\nItalia", carrier: "Poste Italiane", tracking: "1Z999AA10123456784", parcels: "3", weightKg: "42.5", notes: "Consegna al piano terra, orario 8-12.", totalUnits: "72", totalLines: "3" };

export const SAMPLE_FIELDS: Record<DesignKind, Record<string, string>> = {
  location: { code: "ATL-A-01-01-A-01" },
  lpn: { id: "LPN-000123", sku: "AUT-12932", productName: "Synthetic Motor Oil 5W-30 5L", lot: "L2640-4378", quantity: "480", uom: "EA", expiresAt: "2027-03-31", locationCode: "ATL-A-04-04-D-01" },
  receipt: { ref: "ASN-58219", seq: "2", of: "6", supplier: "Clearbrook Beverages" },
  item: ITEM,
  packing_slip: DOC,
  delivery_note: { ...DOC, docNumber: "DDT-2026/0418", reason: "Vendita", incoterm: "Franco destino", appearance: "Scatole su bancale", transportBy: "Vettore", transportDate: "2026-12-09 14:30" },
};
export const SAMPLE_ROWS: Row[] = ROWS;

/** Values every print gets, so a design can show the date and the page number. */
export function withGlobals(fields: Record<string, string | number | undefined>, extra: { page?: number; pages?: number } = {}) {
  const now = new Date();
  return { today: now.toISOString().slice(0, 10), now: now.toISOString().slice(0, 16).replace("T", " "), page: extra.page ?? 1, pages: extra.pages ?? 1, ...fields };
}
