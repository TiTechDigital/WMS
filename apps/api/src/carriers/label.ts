import { code128 } from "./code128.js";
import type { Address, LabelFormat } from "./types.js";

/** Our own shipping label (4x6 inch), used by custom carriers and as a fallback. Returned as base64 so every carrier's label is stored the same way. */
export interface LabelInput { carrierName: string; service: string; tracking: string; reference: string; parcelNo: number; parcels: number; weightKg: number; from: Address; to: Address }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const lines = (a: Address) => [a.company ? `${a.name}, ${a.company}` : a.name, a.street1, a.street2 ?? "", `${a.postalCode} ${a.city}${a.province ? ` (${a.province})` : ""}`, a.country].filter(Boolean);

export function labelSvg(l: LabelInput): string {
  const bars = code128(l.tracking);
  const unit = 360 / bars.length;
  let x = 20, rects = "";
  for (let i = 0; i < bars.length; ) {
    if (bars[i] === "1") { let j = i; while (bars[j] === "1") j++; rects += `<rect x="${(20 + i * unit).toFixed(2)}" y="470" width="${((j - i) * unit).toFixed(2)}" height="70" fill="#000"/>`; i = j; } else i++;
  }
  void x;
  const text = (ls: string[], y: number, size: number) => ls.map((t, i) => `<text x="20" y="${y + i * (size + 4)}" font-size="${size}">${esc(t)}</text>`).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 600" width="400" height="600" font-family="Arial,Helvetica,sans-serif"><rect width="400" height="600" fill="#fff"/>` +
    `<text x="20" y="34" font-size="22" font-weight="700">${esc(l.carrierName)}</text><text x="380" y="34" font-size="18" text-anchor="end">${esc(l.service)}</text><line x1="20" y1="44" x2="380" y2="44" stroke="#000" stroke-width="2"/>` +
    `<text x="20" y="66" font-size="11">FROM</text>${text(lines(l.from), 82, 12)}<line x1="20" y1="150" x2="380" y2="150" stroke="#000"/>` +
    `<text x="20" y="172" font-size="12">SHIP TO</text>${text(lines(l.to), 200, 22)}` +
    `<line x1="20" y1="380" x2="380" y2="380" stroke="#000"/><text x="20" y="404" font-size="14">Ref ${esc(l.reference)}</text><text x="380" y="404" font-size="14" text-anchor="end">${l.weightKg.toFixed(2)} kg · ${l.parcelNo}/${l.parcels}</text>` +
    `${rects}<text x="200" y="566" font-size="18" text-anchor="middle">${esc(l.tracking)}</text></svg>`;
}

export function labelZpl(l: LabelInput): string {
  const z = (s: string) => s.replace(/[\^~\\]/g, " ");
  const ship = lines(l.to);
  return ["^XA^CI28", `^FO30,30^A0N,40,40^FD${z(l.carrierName)}^FS`, `^FO600,35^A0N,30,30^FD${z(l.service)}^FS`,
    `^FO30,90^A0N,22,22^FDFROM ${z(lines(l.from).join(", "))}^FS`,
    ...ship.map((t, i) => `^FO30,${150 + i * 44}^A0N,38,38^FD${z(t)}^FS`),
    `^FO30,420^A0N,26,26^FDRef ${z(l.reference)}  ${l.weightKg.toFixed(2)} kg  ${l.parcelNo}/${l.parcels}^FS`,
    `^BY3,3,160^FO60,480^BCN,160,N,N,N^FD${z(l.tracking)}^FS`, `^FO60,660^A0N,30,30^FD${z(l.tracking)}^FS`, "^XZ"].join("\n");
}

export const toBase64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
export function renderLabel(format: Extract<LabelFormat, "svg" | "zpl">, l: LabelInput) {
  return { format, data: toBase64(format === "zpl" ? labelZpl(l) : labelSvg(l)) };
}
