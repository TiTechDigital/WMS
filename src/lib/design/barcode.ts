import bwipjs from "bwip-js/browser";
import type { Symbology } from "./types";
import { TWO_D } from "./types";

export const SYMBOLOGY_LABEL: Record<Symbology, string> = {
  code128: "Code 128", "gs1-128": "GS1-128 (SSCC, GTIN…)", code39: "Code 39", ean13: "EAN-13", ean8: "EAN-8", upca: "UPC-A",
  itf14: "ITF-14 (cartons)", itf: "Interleaved 2 of 5", qr: "QR code", datamatrix: "Data Matrix", pdf417: "PDF417",
};
export const is2D = (s: Symbology) => (TWO_D as string[]).includes(s);

const BCID: Record<Symbology, string> = {
  code128: "code128", "gs1-128": "gs1-128", code39: "code39", ean13: "ean13", ean8: "ean8", upca: "upca",
  itf14: "itf14", itf: "interleaved2of5", qr: "qrcode", datamatrix: "datamatrix", pdf417: "pdf417",
};

/** Digits only, exact length (the check digit is added when one fewer is given). */
const DIGITS: Partial<Record<Symbology, number[]>> = { ean13: [12, 13], ean8: [7, 8], upca: [11, 12], itf14: [13, 14] };

/** Parse "(01)00614141123452(17)270331" into its application identifiers. */
export function parseGs1(text: string): { ai: string; value: string }[] | null {
  const out: { ai: string; value: string }[] = [];
  const re = /\((\d{2,4})\)([^(]+)/y;
  let i = 0;
  while (i < text.length) { re.lastIndex = i; const m = re.exec(text); if (!m) return null; out.push({ ai: m[1], value: m[2] }); i = re.lastIndex; }
  return out.length ? out : null;
}
/** AIs whose value has a fixed length and so needs no separator after it. */
const FIXED_AI: Record<string, number> = { "00": 18, "01": 14, "02": 14, "11": 6, "12": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };

/** Error message for data a symbology cannot carry, or null when it is fine. Text still holding {fields} is accepted. */
export function validateBarcodeData(symbology: Symbology, data: string): string | null {
  if (!data) return "empty";
  if (/\{[a-zA-Z0-9_.]+\}/.test(data)) return null;
  const digits = DIGITS[symbology];
  if (digits) {
    if (!/^\d+$/.test(data)) return "digits only";
    if (!digits.includes(data.length)) return `${digits.join(" or ")} digits`;
    if (data.length === digits[1] && !checkOk(data)) return "wrong check digit";
  }
  if (symbology === "itf" && (!/^\d+$/.test(data) || data.length % 2)) return "even number of digits";
  if (symbology === "code39" && !/^[0-9A-Z\-. $/+%]+$/.test(data)) return "A-Z, 0-9 and - . space $ / + %";
  if (symbology === "gs1-128") { const p = parseGs1(data); if (!p) return "use (AI)value, e.g. (00)106141411234567897"; for (const g of p) { const n = FIXED_AI[g.ai]; if (n && g.value.length !== n) return `(${g.ai}) needs ${n} digits`; } }
  if (symbology === "code128" && /[^\x20-\x7e]/.test(data)) return "ASCII only";
  if (data.length > 1000) return "too long";
  try { bwipjs.raw(BCID[symbology], textFor(symbology, data), {}); } catch (e) { return String((e as Error).message ?? e).split("\n")[0].slice(0, 80); }
  return null;
}
function checkOk(d: string): boolean {
  let s = 0; const body = d.slice(0, -1);
  for (let i = 0; i < body.length; i++) s += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (s % 10)) % 10 === Number(d[d.length - 1]);
}
const textFor = (s: Symbology, data: string) => data;

export interface Dim { modules: number; rows: number; cols: number }
/** The size of a barcode in modules, from the encoder itself. */
export function dimensions(symbology: Symbology, data: string, ec: "L" | "M" | "Q" | "H" = "M"): Dim | null {
  try {
    const r = bwipjs.raw(BCID[symbology], data, (symbology === "qr" ? { eclevel: ec } : {}) as never) as unknown as { sbs?: number[]; pixs?: number[]; pixx: number; pixy: number }[];
    const f = r[0];
    if (f.pixs) return { modules: f.pixx, cols: f.pixx, rows: f.pixy };
    const m = (f.sbs ?? []).reduce((a, b) => a + b, 0);
    return { modules: m, cols: m, rows: 1 };
  } catch { return null; }
}

/** A real barcode as SVG (fills width × height, with optional readable text). Throws on bad data. */
export function barcodeSvg(symbology: Symbology, data: string, opts: { readable?: boolean; ec?: "L" | "M" | "Q" | "H" } = {}): string {
  const o: Record<string, unknown> = { bcid: BCID[symbology], text: data, includetext: !!opts.readable && !is2D(symbology), textxalign: "center", paddingwidth: 0, paddingheight: 0 };
  if (symbology === "qr") o.eclevel = opts.ec ?? "M";
  if (symbology === "gs1-128") o.parsefnc = false;
  return (bwipjs as unknown as { toSVG: (o: Record<string, unknown>) => string }).toSVG(o);
}

/** Characters shown under a GS1-128 / the plain data otherwise. */
export const readableText = (s: Symbology, data: string) => data;

export interface Layout {
  /** Dots per narrow bar (1-D) or per module (2-D). */
  mw: number;
  /** Real size of the printed symbol in dots, never larger than the box asked for. */
  width: number; height: number;
  /** 1-D only: bar height and the height kept for the characters under the bars. */
  barH: number; textH: number;
}
/** How big a barcode really prints in a box: bars land on whole dots, so the symbol is a little smaller than the box. Preview and printer use the same numbers. */
export function layoutBarcode(symbology: Symbology, data: string, wDots: number, hDots: number, opts: { readable?: boolean; ec?: "L" | "M" | "Q" | "H" } = {}): Layout {
  const d = dimensions(symbology, data, opts.ec);
  if (is2D(symbology) && symbology !== "pdf417") {
    const cols = d?.cols ?? 25, rows = d?.rows ?? cols;
    const mw = Math.max(1, Math.min(symbology === "qr" ? 10 : 12, Math.floor(Math.min(wDots / cols, hDots / rows))));
    return { mw, width: mw * cols, height: mw * rows, barH: mw * rows, textH: 0 };
  }
  const mods = d?.modules ?? 100;
  const textH = opts.readable && !is2D(symbology) ? Math.round(Math.min(30, hDots * 0.25)) : 0;
  const barH = Math.max(8, Math.round(hDots - textH));
  if (symbology === "pdf417") {
    const rows = d?.rows ?? 10, cols = d?.cols ?? 100;
    const mw = Math.max(1, Math.min(10, Math.floor(wDots / cols)));
    return { mw, width: mw * cols, height: Math.min(Math.round(hDots), mw * 3 * rows), barH, textH: 0 };
  }
  const mw = Math.max(1, Math.min(10, Math.floor(wDots / Math.max(1, mods))));
  return { mw, width: mw * mods, height: barH + textH, barH, textH };
}

/**
 * ZPL field commands for one barcode (the caller sets ^FO before and ^FS after).
 * `wDots`/`hDots` are the box before rotation; `orient` is the ZPL orientation.
 */
export function zplBarcode(symbology: Symbology, data: string, wDots: number, hDots: number, opts: { readable?: boolean; ec?: "L" | "M" | "Q" | "H"; orient: "N" | "R" | "I" | "B" }): string {
  const o = opts.orient, rd = opts.readable ? "Y" : "N";
  const L = layoutBarcode(symbology, data, wDots, hDots, opts);
  const by = `^BY${L.mw},3,${L.barH}`;
  const safe = data.replace(/[\^~\\]/g, " ");
  switch (symbology) {
    case "code128": return `${by}^BC${o},${L.barH},${rd},N,N^FD${safe}`;
    case "gs1-128": return `${by}^BC${o},${L.barH},${rd},N,N,D^FD${safe}`;
    case "code39": return `${by}^B3${o},N,${L.barH},${rd},N^FD${safe}`;
    case "ean13": return `${by}^BE${o},${L.barH},${rd},N^FD${safe}`;
    case "ean8": return `${by}^B8${o},${L.barH},${rd},N^FD${safe}`;
    case "upca": return `${by}^BU${o},${L.barH},${rd},N,Y^FD${safe}`;
    case "itf14": return `${by}^BI${o},${L.barH},${rd},N,N^FD${safe}`;
    case "itf": return `${by}^B2${o},${L.barH},${rd},N,N^FD${safe}`;
    case "qr": return `^BQ${o},2,${L.mw}^FD${opts.ec ?? "M"}A,${safe}`;
    case "datamatrix": return `^BX${o},${L.mw},200^FD${safe}`;
    case "pdf417": return `${by}^B7${o},${L.mw * 3},3,,,N^FD${safe}`;
  }
}
