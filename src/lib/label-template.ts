import { encodeSgtin96, rfidWriteZpl } from "./rfid";

/**
 * A label a company designs itself: a size and a list of elements placed in printer dots (203 dpi: 8 dots to the millimetre).
 * Text may contain {fields} that are filled from the thing being printed, so one design serves every label of that kind.
 */
export type LabelKind = "location" | "lpn" | "receipt" | "item";
export type LabelElement =
  | { type: "text"; x: number; y: number; size: number; text: string }
  | { type: "barcode"; x: number; y: number; height: number; text: string }
  | { type: "qr"; x: number; y: number; size: number; text: string }
  | { type: "box"; x: number; y: number; w: number; h: number; thickness: number }
  | { type: "rfid"; gtin: string; serial: string; prefixDigits: number };
export interface LabelTemplate { kind: LabelKind; name: string; widthDots: number; heightDots: number; elements: LabelElement[] }

export const LABEL_KINDS: LabelKind[] = ["location", "lpn", "receipt", "item"];
export const LABEL_FIELDS: Record<LabelKind, string[]> = {
  location: ["code"],
  lpn: ["id", "sku", "productName", "lot", "quantity", "expiresAt", "locationCode"],
  receipt: ["ref", "seq", "of", "supplier"],
  item: ["gtin14", "sku", "name", "serial"],
};
export const SAMPLE: Record<LabelKind, Record<string, string>> = {
  location: { code: "ATL-A-01-01-A-01" },
  lpn: { id: "LPN-000123", sku: "AUT-12932", productName: "Synthetic Motor Oil 5W-30 5L", lot: "L2640-4378", quantity: "480", expiresAt: "2027-03-31", locationCode: "ATL-A-04-04-D-01" },
  receipt: { ref: "ASN-58219", seq: "2", of: "6", supplier: "Clearbrook Beverages" },
  item: { gtin14: "00614141123452", sku: "AUT-12932", name: "Synthetic Motor Oil 5W-30 5L", serial: "42" },
};

export const MAX_ELEMENTS = 40;
const SIZE = { min: 200, max: 2400 };

/** Problems with a design, in plain words. An empty list means it can be saved and printed. */
export function validateTemplate(t: unknown): string[] {
  const out: string[] = [];
  const x = t as Partial<LabelTemplate> | null;
  if (!x || typeof x !== "object") return ["The design is missing."];
  if (!LABEL_KINDS.includes(x.kind as LabelKind)) out.push("Unknown label kind.");
  if (typeof x.name !== "string" || !x.name.trim() || x.name.length > 80) out.push("Give the design a name of up to 80 characters.");
  const num = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;
  if (!num(x.widthDots, SIZE.min, SIZE.max) || !num(x.heightDots, SIZE.min, SIZE.max)) out.push(`Width and height must be between ${SIZE.min} and ${SIZE.max} dots.`);
  if (!Array.isArray(x.elements)) return [...out, "The elements are missing."];
  if (x.elements.length > MAX_ELEMENTS) out.push(`A label can have at most ${MAX_ELEMENTS} elements.`);
  const w = x.widthDots ?? SIZE.max, h = x.heightDots ?? SIZE.max;
  const fields = LABEL_KINDS.includes(x.kind as LabelKind) ? LABEL_FIELDS[x.kind as LabelKind] : [];
  x.elements.slice(0, MAX_ELEMENTS).forEach((e, i) => {
    const at = `Element ${i + 1}`;
    const el = e as Record<string, unknown>;
    if (!e || typeof e !== "object") { out.push(`${at} is not valid.`); return; }
    if (el.type === "rfid") {
      if (typeof el.gtin !== "string" || typeof el.serial !== "string" || !num(el.prefixDigits, 6, 12)) out.push(`${at}: the tag needs a GTIN field, a serial field and a company prefix of 6 to 12 digits.`);
    } else {
      if (!["text", "barcode", "qr", "box"].includes(el.type as string)) { out.push(`${at}: unknown type.`); return; }
      if (!num(el.x, 0, w) || !num(el.y, 0, h)) out.push(`${at}: it sits outside the label.`);
      if (el.type === "text" && !num(el.size, 8, 400)) out.push(`${at}: text size must be 8 to 400 dots.`);
      if (el.type === "barcode" && !num(el.height, 20, 800)) out.push(`${at}: barcode height must be 20 to 800 dots.`);
      if (el.type === "qr" && !num(el.size, 1, 10)) out.push(`${at}: QR size must be 1 to 10.`);
      if (el.type === "box" && (!num(el.w, 1, w) || !num(el.h, 1, h) || !num(el.thickness, 1, 100))) out.push(`${at}: the box needs a size and a line thickness.`);
      if (el.type !== "box" && (typeof el.text !== "string" || el.text.length > 200)) out.push(`${at}: text is up to 200 characters.`);
    }
    for (const key of ["text", "gtin", "serial"]) {
      const v = el[key];
      if (typeof v === "string") for (const m of v.matchAll(/\{(\w+)\}/g)) if (!fields.includes(m[1])) out.push(`${at}: {${m[1]}} is not a field of this label.`);
    }
  });
  return out;
}

const safe = (s: string) => s.replace(/[\^~\\]/g, " ");
const fill = (text: string, data: Record<string, string | number | undefined>) => text.replace(/\{(\w+)\}/g, (_, k) => String(data[k] ?? ""));

/** The printer language for one label. Throws when the design is not valid, so a broken design never reaches a printer. */
export function renderZpl(t: LabelTemplate, data: Record<string, string | number | undefined>): string {
  const problems = validateTemplate(t);
  if (problems.length) throw new Error(problems[0]);
  const lines = ["^XA", `^PW${Math.round(t.widthDots)}`, `^LL${Math.round(t.heightDots)}`, "^CI28"];
  for (const e of t.elements) {
    const r = Math.round;
    if (e.type === "text") lines.push(`^FO${r(e.x)},${r(e.y)}^A0N,${r(e.size)},${r(e.size)}^FD${safe(fill(e.text, data))}^FS`);
    else if (e.type === "barcode") lines.push("^BY3,3," + r(e.height), `^FO${r(e.x)},${r(e.y)}^BCN,${r(e.height)},N,N,N^FD${safe(fill(e.text, data))}^FS`);
    else if (e.type === "qr") lines.push(`^FO${r(e.x)},${r(e.y)}^BQN,2,${r(e.size)}^FDQA,${safe(fill(e.text, data))}^FS`);
    else if (e.type === "box") lines.push(`^FO${r(e.x)},${r(e.y)}^GB${r(e.w)},${r(e.h)},${r(e.thickness)}^FS`);
    else lines.push(rfidWriteZpl(encodeSgtin96(fill(e.gtin, data), BigInt(fill(e.serial, data) || "0"), e.prefixDigits)));
  }
  lines.push("^XZ");
  return lines.join("\n");
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** An approximate picture of the label for the designer: the real printer may draw fonts and bars a little differently. */
export function renderSvg(t: LabelTemplate, data: Record<string, string | number | undefined>): string {
  const body = t.elements.map((e) => {
    if (e.type === "text") return `<text x="${e.x}" y="${e.y + e.size * 0.8}" font-size="${e.size * 0.85}" font-family="Helvetica,Arial,sans-serif">${esc(fill(e.text, data))}</text>`;
    if (e.type === "barcode") {
      const txt = fill(e.text, data), n = Math.max(20, Math.min(120, txt.length * 11 + 22));
      const bars = Array.from({ length: n }, (_, i) => ((i * 7 + txt.charCodeAt(i % Math.max(1, txt.length)) * 3) % 5 < 2 ? `<rect x="${e.x + i * 3}" y="${e.y}" width="${1 + (i % 3)}" height="${e.height}"/>` : "")).join("");
      return `<g fill="#000">${bars}</g>`;
    }
    if (e.type === "qr") { const s = e.size * 25; return `<g><rect x="${e.x}" y="${e.y}" width="${s}" height="${s}" fill="none" stroke="#000" stroke-width="3"/><text x="${e.x + s / 2}" y="${e.y + s / 2 + 8}" text-anchor="middle" font-size="24">QR</text></g>`; }
    if (e.type === "box") return `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" fill="none" stroke="#000" stroke-width="${e.thickness}"/>`;
    return `<text x="10" y="${t.heightDots - 10}" font-size="22" fill="#2563eb">RFID tag: ${esc(fill(e.gtin, data))} / ${esc(fill(e.serial, data))}</text>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${t.widthDots} ${t.heightDots}" role="img"><rect width="100%" height="100%" fill="#fff" stroke="#999"/>${body}</svg>`;
}

/** A starting design for each kind, close to the labels the app prints by default. */
export function defaultTemplate(kind: LabelKind): LabelTemplate {
  const base = { kind, name: "Standard", widthDots: 812 };
  switch (kind) {
    case "location": return { ...base, heightDots: 406, elements: [{ type: "text", x: 30, y: 30, size: 80, text: "{code}" }, { type: "barcode", x: 60, y: 150, height: 170, text: "{code}" }] };
    case "lpn": return { ...base, heightDots: 1218, elements: [
      { type: "text", x: 30, y: 30, size: 34, text: "PALLET" }, { type: "text", x: 30, y: 80, size: 90, text: "{id}" }, { type: "box", x: 30, y: 190, w: 750, h: 3, thickness: 3 },
      { type: "text", x: 30, y: 215, size: 70, text: "{sku}" }, { type: "text", x: 30, y: 300, size: 36, text: "{productName}" }, { type: "text", x: 30, y: 360, size: 44, text: "Lot {lot}" },
      { type: "text", x: 30, y: 420, size: 44, text: "Qty {quantity}   Exp {expiresAt}" }, { type: "text", x: 30, y: 480, size: 36, text: "At {locationCode}" }, { type: "barcode", x: 60, y: 600, height: 260, text: "{id}" }] };
    case "receipt": return { ...base, heightDots: 1218, elements: [
      { type: "text", x: 30, y: 30, size: 34, text: "RECEIPT PALLET" }, { type: "text", x: 30, y: 80, size: 90, text: "{ref}" }, { type: "text", x: 30, y: 200, size: 60, text: "{seq} / {of}" },
      { type: "text", x: 30, y: 280, size: 40, text: "{supplier}" }, { type: "barcode", x: 60, y: 400, height: 260, text: "{ref}-{seq}" }] };
    case "item": return { ...base, heightDots: 406, elements: [
      { type: "text", x: 30, y: 30, size: 60, text: "{sku}" }, { type: "text", x: 30, y: 100, size: 34, text: "{name}" }, { type: "text", x: 30, y: 150, size: 34, text: "SN {serial}" },
      { type: "barcode", x: 30, y: 220, height: 120, text: "{gtin14}" }, { type: "rfid", gtin: "{gtin14}", serial: "{serial}", prefixDigits: 7 }] };
  }
}
