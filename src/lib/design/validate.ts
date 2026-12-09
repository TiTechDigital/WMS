import { DESIGN_KINDS, LIMITS, SYMBOLOGIES, isDocKind, type Design, type DesignElement } from "./types";
import { validateBarcodeData } from "./barcode";

export interface Issue { id?: string; message: string }
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);

/** Everything wrong with a design (empty list = fine). Shared by the editor, the API and the printers. */
export function designIssues(d: unknown): Issue[] {
  const out: Issue[] = [];
  const bad = (message: string, id?: string) => out.push({ id, message });
  if (!d || typeof d !== "object") return [{ message: "not a design" }];
  const x = d as Design;
  if (x.version !== 2) bad("version must be 2");
  if (!DESIGN_KINDS.includes(x.kind)) bad("unknown kind");
  if (typeof x.name !== "string" || !x.name.trim() || x.name.length > 80) bad("name required (max 80 characters)");
  const lim = isDocKind(x.kind) ? LIMITS.doc : LIMITS.label;
  if (!x.page || !num(x.page.w) || !num(x.page.h) || x.page.w < lim.min || x.page.h < lim.min || x.page.w > lim.max || x.page.h > lim.max) bad(`page must be ${lim.min}–${lim.max} mm`);
  if (x.dpi !== undefined && ![203, 300, 600].includes(x.dpi)) bad("dpi must be 203, 300 or 600");
  if (!Array.isArray(x.elements)) return [...out, { message: "elements missing" }];
  if (x.elements.length > LIMITS.elements) bad(`at most ${LIMITS.elements} elements`);
  const ids = new Set<string>();
  for (const e of x.elements as DesignElement[]) {
    if (!e || typeof e !== "object") { bad("element is not an object"); continue; }
    if (typeof e.id !== "string" || !e.id || e.id.length > 40) { bad("element id missing"); continue; }
    if (ids.has(e.id)) bad("duplicate element id", e.id);
    ids.add(e.id);
    if (!num(e.x) || !num(e.y)) bad("position must be numbers", e.id);
    if (e.rotation !== undefined && ![0, 90, 180, 270].includes(e.rotation)) bad("rotation must be 0, 90, 180 or 270", e.id);
    if (e.pages !== undefined && !["all", "first", "last", "notFirst"].includes(e.pages)) bad("bad pages value", e.id);
    const box = e.type !== "rfid" ? e : null;
    if (box && (!num(box.w) || !num(box.h) || box.w <= 0 || box.h <= 0 || box.w > 1000 || box.h > 1000)) bad("size must be positive", e.id);
    switch (e.type) {
      case "text":
        if (typeof e.text !== "string" || e.text.length > LIMITS.textLen) bad(`text max ${LIMITS.textLen} characters`, e.id);
        if (!num(e.size) || e.size < 1 || e.size > 100) bad("text size 1–100 mm", e.id);
        break;
      case "barcode": {
        if (!SYMBOLOGIES.includes(e.symbology)) { bad("unknown symbology", e.id); break; }
        if (typeof e.data !== "string" || e.data.length > LIMITS.dataLen) { bad("barcode data too long", e.id); break; }
        const m = validateBarcodeData(e.symbology, e.data);
        if (m) bad(`barcode: ${m}`, e.id);
        break;
      }
      case "box": if (!num(e.thickness) || e.thickness < 0 || e.thickness > 50) bad("thickness 0–50 mm", e.id); break;
      case "image":
        if (typeof e.src !== "string" || !/^data:image\/(png|jpeg|gif|webp);base64,/.test(e.src)) bad("image must be an embedded png/jpeg/gif/webp", e.id);
        else if (e.src.length > LIMITS.imageBytes * 1.4) bad(`image larger than ${Math.round(LIMITS.imageBytes / 1000)} KB`, e.id);
        break;
      case "table":
        if (!Array.isArray(e.columns) || !e.columns.length || e.columns.length > LIMITS.columns) bad(`table needs 1–${LIMITS.columns} columns`, e.id);
        else for (const c of e.columns) if (!c || typeof c.field !== "string" || !c.field || !num(c.w) || c.w <= 0 || typeof c.header !== "string") { bad("bad table column", e.id); break; }
        if (!num(e.rowH) || e.rowH < 2 || !num(e.size) || e.size < 1) bad("table row/text size", e.id);
        if (!isDocKind(x.kind)) bad("tables are for documents", e.id);
        break;
      case "rfid":
        if (!/\{/.test(e.gtin) && !/^\d{14}$/.test(e.gtin)) bad("RFID gtin needs 14 digits", e.id);
        if (!num(e.prefixDigits) || e.prefixDigits < 6 || e.prefixDigits > 12) bad("prefixDigits 6–12", e.id);
        if (isDocKind(x.kind)) bad("RFID is for labels", e.id);
        break;
      default: bad("unknown element type", (e as DesignElement).id);
    }
  }
  return out;
}
export const designError = (d: unknown): string | null => { const i = designIssues(d); return i.length ? i.map((x) => (x.id ? `${x.id}: ` : "") + x.message).slice(0, 5).join("; ") : null; };
