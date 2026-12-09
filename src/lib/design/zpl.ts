import type { BarcodeEl, BoxEl, Data, Design, DesignElement, ImageEl, RfidEl, Rotation, TextEl } from "./types";
import { isDocKind } from "./types";
import { fill } from "./fill";
import { fitSize, LINE } from "./text";
import { boundsOf } from "./geometry";
import { validateBarcodeData, zplBarcode } from "./barcode";
import { designError } from "./validate";
import { getRaster, rasterToGfa, rotateRaster } from "./raster";
import { encodeSgtin96, rfidWriteZpl } from "../rfid";

export const mmToDots = (mm: number, dpi: number) => Math.round((mm * dpi) / 25.4);
const ORIENT: Record<Rotation, "N" | "R" | "I" | "B"> = { 0: "N", 90: "R", 180: "I", 270: "B" };
const safe = (s: string) => s.replace(/[\^~\\]/g, " ");
export const imageDots = (e: ImageEl, dpi: number) => ({ w: Math.max(1, mmToDots(e.w, dpi)), h: Math.max(1, mmToDots(e.h, dpi)) });

/** Pictures that must be turned into dots before renderZpl can print them (needs a browser; call once, then renderZpl is synchronous). */
export async function prepareImages(d: Design): Promise<void> {
  const { rasterizeImage } = await import("./raster");
  const dpi = d.dpi ?? 203;
  for (const e of d.elements) if (e.type === "image" && !e.hidden) { const s = imageDots(e, dpi); await rasterizeImage(e.src, s.w, s.h, e.threshold ?? 128); }
}

/**
 * The printer language (ZPL II) for a label. Throws when the design is not valid or a barcode cannot carry its data,
 * so a wrong code never reaches a printer. Rotated elements are placed by their on-page box, like the picture.
 */
export function renderZpl(d: Design, data: Data): string {
  if (isDocKind(d.kind)) throw new Error("Documents print on a normal printer, not as ZPL.");
  const err = designError(d);
  if (err) throw new Error(err);
  const dpi = d.dpi ?? 203, dots = (mm: number) => mmToDots(mm, dpi);
  const out = ["^XA", "^CI28", "^LH0,0", `^PW${dots(d.page.w)}`, `^LL${dots(d.page.h)}`];
  for (const e of d.elements) {
    if (e.hidden) continue;
    const rot = (e.rotation ?? 0) as Rotation, o = ORIENT[rot];
    const b = boundsOf(e);
    const fo = `^FO${dots(b.x)},${dots(b.y)}`;
    if (e.type === "text") out.push(...textZpl(e, fo, o, data, dpi));
    else if (e.type === "barcode") out.push(barcodeZpl(e, fo, o, data, dpi));
    else if (e.type === "box") out.push(boxZpl(e, dots, b));
    else if (e.type === "image") out.push(imageZpl(e, fo, rot, dpi));
    else if (e.type === "rfid") out.push(rfidZpl(e, data));
  }
  out.push("^XZ");
  return out.join("\n");
}

function textZpl(e: TextEl, fo: string, o: string, data: Data, dpi: number): string[] {
  const dots = (mm: number) => mmToDots(mm, dpi);
  const text = fill(e.text, data);
  if (!text.trim()) return [];
  const w = dots(e.w), h = dots(e.h);
  const mmSize = e.wrap ? e.size : fitSize(text.replace(/\r?\n/g, " "), e.w, e.size, e.font, e.bold);
  const size = Math.max(6, dots(mmSize));
  const pitch = Math.round(size * LINE), spacing = pitch - size;
  const lines = e.wrap ? Math.max(1, Math.floor(h / pitch)) : 1;
  const just = e.align === "center" ? "C" : e.align === "right" ? "R" : "L";
  const font = `^A0${o},${size},${Math.round(size * 0.8)}`;
  // ^FB wraps inside the box; the field is the width of the box before rotation.
  const body = text.split(/\r?\n/).map(safe).join(e.wrap ? "\\&" : " ");
  const field = `${font}^FB${w},${lines},${spacing},${just},0^FD${body}^FS`;
  const parts: string[] = [];
  if (e.invert) parts.push(`${fo}^GB${o === "R" || o === "B" ? h : w},${o === "R" || o === "B" ? w : h},${Math.min(w, h)}^FS`);
  parts.push(`${fo}${e.invert ? "^FR" : ""}${field}`);
  if (e.bold) parts.push(`${fo.replace(/(\d+),(\d+)/, (_m, x, y) => `${Number(x) + 1},${Number(y)}`)}${e.invert ? "^FR" : ""}${field}`);
  return parts;
}

function barcodeZpl(e: BarcodeEl, fo: string, o: "N" | "R" | "I" | "B", data: Data, dpi: number): string {
  const text = fill(e.data, data);
  const bad = validateBarcodeData(e.symbology, text);
  if (bad) throw new Error(`Barcode ${e.name ?? e.id}: ${bad} (${text || "empty"})`);
  // The box is given before rotation: its width runs along the bars.
  return `${fo}${zplBarcode(e.symbology, text, mmToDots(e.w, dpi), mmToDots(e.h, dpi), { readable: e.readable, ec: e.ec, orient: o })}^FS`;
}

function boxZpl(e: BoxEl, dots: (mm: number) => number, b: { x: number; y: number; w: number; h: number }): string {
  const w = Math.max(1, dots(b.w)), h = Math.max(1, dots(b.h));
  const t = e.fill ? Math.min(w, h) : Math.max(1, Math.min(dots(e.thickness), Math.floor(Math.min(w, h) / 2) || 1));
  return `^FO${dots(b.x)},${dots(b.y)}^GB${w},${h},${t}^FS`;
}

function imageZpl(e: ImageEl, fo: string, rot: Rotation, dpi: number): string {
  const s = imageDots(e, dpi), r = getRaster(e.src, s.w, s.h, e.threshold ?? 128);
  if (!r) return `^FX picture ${e.id} not prepared`;
  return `${fo}${rasterToGfa(rotateRaster(r, rot))}^FS`;
}

function rfidZpl(e: RfidEl, data: Data): string {
  const gtin = fill(e.gtin, data), serial = fill(e.serial, data) || "0";
  return rfidWriteZpl(encodeSgtin96(gtin, BigInt(serial), e.prefixDigits));
}
export type { DesignElement };
