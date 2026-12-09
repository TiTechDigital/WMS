import type { Design, DesignElement, DesignKind, LabelKind, TableColumn } from "./types";
import type { LabelTemplate } from "../label-template";

let seq = 0;
/** A short id that is not used by any element of the design yet. */
export function newId(existing: DesignElement[], prefix = "e"): string {
  const used = new Set(existing.map((e) => e.id));
  let n = existing.length + 1;
  while (used.has(`${prefix}${n}`)) n++;
  seq++;
  return `${prefix}${n}`;
}

const t = (id: string, x: number, y: number, w: number, h: number, text: string, size: number, o: Partial<DesignElement> = {}): DesignElement => ({ id, type: "text", x, y, w, h, text, size, ...o }) as DesignElement;
const bc = (id: string, x: number, y: number, w: number, h: number, data: string, o: Partial<DesignElement> = {}): DesignElement => ({ id, type: "barcode", x, y, w, h, symbology: "code128", data, ...o }) as DesignElement;
const box = (id: string, x: number, y: number, w: number, h: number, thickness = 0.4, fill = false): DesignElement => ({ id, type: "box", x, y, w, h, thickness, fill });

const slipCols: TableColumn[] = [
  { header: "#", field: "line", w: 8, align: "center" }, { header: "SKU", field: "sku", w: 32 }, { header: "Description", field: "name", w: 70 },
  { header: "Lot", field: "lot", w: 28 }, { header: "Qty", field: "quantity", w: 16, align: "right" }, { header: "Shipped", field: "shipped", w: 20, align: "right" },
];
const ddtCols: TableColumn[] = [
  { header: "#", field: "line", w: 8, align: "center" }, { header: "SKU", field: "sku", w: 32 }, { header: "Description", field: "name", w: 78 },
  { header: "Lot", field: "lot", w: 30 }, { header: "UoM", field: "uom", w: 14, align: "center" }, { header: "Qty", field: "shipped", w: 18, align: "right" },
];

const headerOnFirst = (ids: string[], els: DesignElement[]): DesignElement[] => els.map((e) => (ids.includes(e.id) ? { ...e, pages: "first" as const } : e));

/** A starting design for each kind: close to what the app printed before the designer existed. */
export function defaultDesign(kind: DesignKind): Design {
  const label = (h: number, elements: DesignElement[]): Design => ({ version: 2, kind, name: "Standard", page: { w: 101.6, h }, dpi: 203, elements });
  switch (kind) {
    case "location": return label(50.8, [t("e1", 3.75, 3.75, 93, 11, "{code}", 10, { bold: true }), bc("e2", 7.5, 19, 86, 26, "{code}")]);
    case "lpn": return label(152.4, [
      t("e1", 3.75, 3.75, 93, 5, "PALLET", 4.2), t("e2", 3.75, 10, 93, 12, "{id}", 11, { bold: true }), box("e3", 3.75, 23.75, 93.75, 0.4, 0.4, true),
      t("e4", 3.75, 27, 93, 9, "{sku}", 8.7), t("e5", 3.75, 37.5, 93, 9, "{productName}", 4.5, { wrap: true }), t("e6", 3.75, 45, 93, 6, "Lot {lot}", 5.5),
      t("e7", 3.75, 52.5, 93, 6, "Qty {quantity} {uom}   Exp {expiresAt}", 5.5), t("e8", 3.75, 60, 93, 5, "At {locationCode}", 4.5), bc("e9", 7.5, 75, 86, 32, "{id}", { readable: true })]);
    case "receipt": return label(152.4, [
      t("e1", 3.75, 3.75, 93, 5, "RECEIPT PALLET", 4.2), t("e2", 3.75, 10, 93, 12, "{ref}", 11, { bold: true }), t("e3", 3.75, 25, 93, 8, "{seq} / {of}", 7.5),
      t("e4", 3.75, 35, 93, 6, "{supplier}", 5), bc("e5", 7.5, 50, 86, 32, "{ref}-{seq}", { readable: true })]);
    case "item": return label(50.8, [
      t("e1", 3.75, 3.75, 93, 8, "{sku}", 7.5, { bold: true }), t("e2", 3.75, 12.5, 93, 5, "{name}", 4.2), t("e3", 3.75, 18.75, 93, 5, "SN {serial}", 4.2),
      bc("e4", 3.75, 27.5, 60, 15, "{gtin14}", { symbology: "itf14", readable: true }), { id: "e5", type: "rfid", x: 0, y: 0, gtin: "{gtin14}", serial: "{serial}", prefixDigits: 7 }]);
    case "packing_slip": return { version: 2, kind, name: "Standard", page: { w: 210, h: 297 }, margin: 12, elements: headerOnFirst(["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11", "e12"], [
      t("e1", 12, 12, 100, 9, "{company}", 6, { bold: true }), t("e2", 12, 22, 100, 5, "{site}", 3.5),
      t("e3", 112, 12, 86, 10, "PACKING SLIP", 7, { bold: true, align: "right" }), bc("e4", 138, 24, 60, 12, "{order}", { readable: true }),
      box("e5", 12, 40, 186, 0.4, 0.4, true),
      t("e6", 12, 44, 90, 5, "SHIP TO", 3, { bold: true }), t("e7", 12, 49, 90, 24, "{shipTo}", 4, { wrap: true }),
      t("e8", 112, 44, 86, 5, "ORDER", 3, { bold: true }), t("e9", 112, 49, 86, 5, "{order}   {reference}", 4), t("e10", 112, 55, 86, 5, "Date {date}", 4),
      t("e11", 112, 61, 86, 5, "{carrier} {tracking}", 4), t("e12", 112, 67, 86, 5, "Parcels {parcels}   Weight {weightKg} kg", 4),
      { id: "e13", type: "table", x: 12, y: 80, w: 186, h: 170, columns: slipCols, rowH: 7, size: 3.4, header: true, grid: true, zebra: true },
      t("e14", 12, 252, 186, 12, "{notes}", 3.6, { wrap: true, pages: "last" }), t("e15", 12, 266, 120, 5, "Lines {totalLines}   Units {totalUnits}", 4, { bold: true, pages: "last" }),
      t("e16", 12, 285, 186, 5, "{company} - page {page} of {pages}", 3, { align: "center" }),
      t("e17", 12, 4, 186, 5, "{company} - {order} (continued)", 3, { pages: "notFirst" })]) };
    case "delivery_note": return { version: 2, kind, name: "DDT", page: { w: 210, h: 297 }, margin: 12, elements: headerOnFirst(["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10", "e11"], [
      t("e1", 12, 12, 100, 9, "{company}", 6, { bold: true }), t("e2", 12, 22, 100, 5, "{site}", 3.5),
      t("e3", 112, 12, 86, 8, "DOCUMENTO DI TRASPORTO", 5, { bold: true, align: "right" }), t("e4", 112, 21, 86, 5, "DDT {docNumber}   {date}", 4, { align: "right" }),
      box("e5", 12, 38, 186, 0.4, 0.4, true),
      box("e6", 12, 42, 90, 30), t("e7", 14, 43.5, 86, 4, "DESTINATARIO", 2.8, { bold: true }), t("e8", 14, 48, 86, 22, "{customer}\n{shipTo}", 3.8, { wrap: true }),
      box("e9", 108, 42, 90, 30), t("e10", 110, 43.5, 86, 4, "TRASPORTO", 2.8, { bold: true }), t("e11", 110, 48, 86, 22, "Causale: {reason}\nResa: {incoterm}\nAspetto: {appearance}\nVettore: {carrier}", 3.8, { wrap: true }),
      { id: "e12", type: "table", x: 12, y: 78, w: 186, h: 165, columns: ddtCols, rowH: 7, size: 3.4, header: true, grid: true },
      box("e13", 12, 246, 186, 26, 0.3), t("e14", 14, 247, 90, 4, "Colli {parcels}   Peso {weightKg} kg   Data ritiro {transportDate}", 3.5, { pages: "last" }),
      t("e15", 14, 252, 90, 4, "Firma conducente", 2.8, { pages: "last" }), t("e16", 108, 252, 88, 4, "Firma destinatario", 2.8, { pages: "last" }),
      t("e17", 12, 285, 186, 5, "pag. {page} di {pages}", 3, { align: "center" }),
      t("e18", 12, 4, 186, 5, "{company} - DDT {docNumber} (segue)", 3, { pages: "notFirst" })]) };
  }
}

/** A label designed with the old, dots-based editor becomes a design in millimetres (203 dpi: 8 dots to the millimetre). */
export function fromLegacy(old: LabelTemplate): Design {
  const mm = (d: number) => Math.round((d / 8) * 100) / 100;
  const els: DesignElement[] = [];
  old.elements.forEach((e, i) => {
    const id = `e${i + 1}`;
    if (e.type === "text") els.push({ id, type: "text", x: mm(e.x), y: mm(e.y), w: Math.max(5, mm(old.widthDots - e.x)), h: mm(e.size * 1.2), text: e.text, size: mm(e.size) });
    else if (e.type === "barcode") els.push({ id, type: "barcode", x: mm(e.x), y: mm(e.y), w: Math.max(20, mm(old.widthDots - e.x * 2)), h: mm(e.height), symbology: "code128", data: e.text });
    else if (e.type === "qr") els.push({ id, type: "barcode", x: mm(e.x), y: mm(e.y), w: mm(e.size * 25), h: mm(e.size * 25), symbology: "qr", data: e.text });
    else if (e.type === "box") els.push({ id, type: "box", x: mm(e.x), y: mm(e.y), w: mm(e.w), h: mm(e.h), thickness: mm(e.thickness) });
    else els.push({ id, type: "rfid", x: 0, y: 0, gtin: e.gtin, serial: e.serial, prefixDigits: e.prefixDigits });
  });
  return { version: 2, kind: old.kind as LabelKind, name: old.name, page: { w: mm(old.widthDots), h: mm(old.heightDots) }, dpi: 203, elements: els };
}
