import type { BarcodeEl, Data, Design, DesignElement, ImageEl, PrintData, Row, TableEl, TextEl } from "./types";
import { isDocKind } from "./types";
import { fill } from "./fill";
import { barcodeSvg, layoutBarcode, validateBarcodeData } from "./barcode";
import { boundsOf } from "./geometry";
import { LINE } from "./zpl";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const num = (n: number) => String(Math.round(n * 1000) / 1000);
const FONT: Record<string, string> = { sans: "Helvetica, Arial, sans-serif", serif: "Georgia, 'Times New Roman', serif", mono: "'Courier New', monospace" };

/** Average character width as a share of the font size; good enough to wrap lines the same way on screen and on paper. */
export function charWidth(font: string | undefined, bold: boolean | undefined): number {
  const base = font === "mono" ? 0.6 : font === "serif" ? 0.47 : 0.5;
  return base * (bold ? 1.07 : 1);
}
export function wrapText(text: string, maxW: number, size: number, font?: string, bold?: boolean, wrap = true): string[] {
  const cw = size * charWidth(font, bold);
  const max = Math.max(1, Math.floor(maxW / cw));
  const out: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!wrap) { out.push(para); continue; }
    let line = "";
    for (const word of para.split(/ +/)) {
      if (!line) line = word;
      else if ((line + " " + word).length <= max) line += " " + word;
      else { out.push(line); line = word; }
      while (line.length > max) { out.push(line.slice(0, max)); line = line.slice(max); }
    }
    out.push(line);
  }
  return out;
}

const showOn = (e: DesignElement, page: number, pages: number) => {
  const p = e.pages ?? "all";
  return p === "all" || (p === "first" && page === 1) || (p === "last" && page === pages) || (p === "notFirst" && page > 1);
};

/** How many rows of a table fit on its first page and on each following page. */
export function tableCapacity(d: Design, t: TableEl): { first: number; next: number } {
  const hdr = t.header === false ? 0 : t.rowH;
  const bottom = t.y + t.h, m = d.margin ?? 10;
  return { first: Math.max(1, Math.floor((t.h - hdr) / t.rowH)), next: Math.max(1, Math.floor((bottom - m - hdr) / t.rowH)) };
}
export function pageCount(d: Design, rows: Row[] = []): number {
  if (!isDocKind(d.kind)) return 1;
  let pages = 1;
  for (const e of d.elements) if (e.type === "table" && !e.hidden) {
    const c = tableCapacity(d, e);
    pages = Math.max(pages, rows.length <= c.first ? 1 : 1 + Math.ceil((rows.length - c.first) / c.next));
  }
  return pages;
}

function textSvg(e: TextEl, data: Data): string {
  const text = fill(e.text, data);
  const lines = wrapText(text, e.w - 0.6, e.size, e.font, e.bold, !!e.wrap);
  const pitch = e.size * LINE;
  const maxLines = e.wrap ? Math.max(1, Math.floor(e.h / pitch + 0.01)) : 1;
  const anchor = e.align === "center" ? "middle" : e.align === "right" ? "end" : "start";
  const tx = e.align === "center" ? e.x + e.w / 2 : e.align === "right" ? e.x + e.w - 0.3 : e.x + 0.3;
  const tspans = lines.slice(0, maxLines).map((l, i) => `<tspan x="${num(tx)}" y="${num(e.y + e.size * 0.82 + i * pitch)}">${esc(l) || "&#160;"}</tspan>`).join("");
  const bg = e.invert ? `<rect x="${num(e.x)}" y="${num(e.y)}" width="${num(e.w)}" height="${num(e.h)}" fill="#000"/>` : "";
  return `${bg}<text font-family="${FONT[e.font ?? "sans"]}" font-size="${num(e.size)}" ${e.bold ? 'font-weight="700" ' : ""}${e.italic ? 'font-style="italic" ' : ""}fill="${e.invert ? "#fff" : "#000"}" text-anchor="${anchor}" xml:space="preserve">${tspans}</text>`;
}

/** A barcode exactly as the printer will draw it: whole-dot bars, left/top at the corner of its on-page box, rotated like ZPL does. */
function barcodeGroup(e: BarcodeEl, d: Design, data: Data, editor: boolean, faint: string): string {
  const text = fill(e.data, data), bad = validateBarcodeData(e.symbology, text);
  const id = editor ? ` data-id="${esc(e.id)}"` : "";
  const rot = (e.rotation ?? 0) as number;
  if (bad) {
    const tr = rot ? ` transform="rotate(${rot} ${num(e.x + e.w / 2)} ${num(e.y + e.h / 2)})"` : "";
    return `<g${id}${tr}${faint}><rect x="${num(e.x)}" y="${num(e.y)}" width="${num(e.w)}" height="${num(e.h)}" fill="#fee2e2" stroke="#dc2626" stroke-width="0.3"/><text x="${num(e.x + e.w / 2)}" y="${num(e.y + e.h / 2)}" font-size="${num(Math.min(3, e.h / 3))}" text-anchor="middle" fill="#dc2626" font-family="Arial">${esc(bad)}</text></g>`;
  }
  const dpi = d.dpi ?? 203, dots = (mm: number) => Math.round((mm * dpi) / 25.4), mm = (n: number) => (n * 25.4) / dpi;
  const L = layoutBarcode(e.symbology, text, dots(e.w), dots(e.h), { readable: e.readable, ec: e.ec });
  const sw = mm(L.width), sh = mm(L.height), barH = mm(L.barH), textH = mm(L.textH);
  const bb = boundsOf(e), rw = rot === 90 || rot === 270 ? sh : sw, rh = rot === 90 || rot === 270 ? sw : sh;
  const cx = bb.x + rw / 2, cy = bb.y + rh / 2, x = cx - sw / 2, y = cy - sh / 2;
  const svg = barcodeSvg(e.symbology, text, { readable: false, ec: e.ec });
  const vb = /viewBox="([^"]+)"/.exec(svg)?.[1] ?? "0 0 100 50";
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  const label = L.textH ? `<text x="${num(x + sw / 2)}" y="${num(y + barH + textH * 0.85)}" font-size="${num(textH * 0.9)}" text-anchor="middle" font-family="${FONT.mono}">${esc(text)}</text>` : "";
  const tr = rot ? ` transform="rotate(${rot} ${num(cx)} ${num(cy)})"` : "";
  return `<g${id}${tr}${faint}><svg x="${num(x)}" y="${num(y)}" width="${num(sw)}" height="${num(L.textH ? barH : sh)}" viewBox="${vb}" preserveAspectRatio="none">${inner}</svg>${label}</g>`;
}

function tableSvg(e: TableEl, d: Design, page: number, rows: Row[], data: Data): string {
  const cap = tableCapacity(d, e), m = d.margin ?? 10;
  const start = page === 1 ? 0 : cap.first + (page - 2) * cap.next;
  const count = page === 1 ? cap.first : cap.next;
  const slice = rows.slice(start, start + count);
  const top = page === 1 ? e.y : m;
  const totalW = e.columns.reduce((s, c) => s + c.w, 0) || 1, scale = e.w / totalW;
  const out: string[] = [];
  let y = top;
  const cell = (c: TableEl["columns"][number], x: number, w: number, yy: number, text: string, bold: boolean) => {
    const anchor = c.align === "right" ? "end" : c.align === "center" ? "middle" : "start";
    const tx = c.align === "right" ? x + w - 0.8 : c.align === "center" ? x + w / 2 : x + 0.8;
    const id = `c${Math.round(x * 100)}_${Math.round(yy * 100)}`;
    return `<clipPath id="${e.id}-${id}"><rect x="${num(x)}" y="${num(yy)}" width="${num(w)}" height="${num(e.rowH)}"/></clipPath><text clip-path="url(#${e.id}-${id})" x="${num(tx)}" y="${num(yy + e.rowH / 2 + e.size * 0.35)}" font-size="${num(e.size)}" font-family="${FONT.sans}" ${bold ? 'font-weight="700" ' : ""}text-anchor="${anchor}">${esc(text)}</text>`;
  };
  if (e.header !== false) {
    out.push(`<rect x="${num(e.x)}" y="${num(y)}" width="${num(e.w)}" height="${num(e.rowH)}" fill="#e5e7eb"/>`);
    let x = e.x;
    for (const c of e.columns) { const w = c.w * scale; out.push(cell(c, x, w, y, c.header, true)); x += w; }
    y += e.rowH;
  }
  slice.forEach((r, i) => {
    if (e.zebra && i % 2 === 1) out.push(`<rect x="${num(e.x)}" y="${num(y)}" width="${num(e.w)}" height="${num(e.rowH)}" fill="#f3f4f6"/>`);
    let x = e.x;
    for (const c of e.columns) { const w = c.w * scale; out.push(cell(c, x, w, y, fill(`{${c.field}}`, r), false)); x += w; }
    y += e.rowH;
  });
  if (e.grid) {
    const bottom = y, hx: string[] = [];
    for (let yy = top; yy <= bottom + 0.01; yy += e.rowH) hx.push(`M${num(e.x)} ${num(yy)}H${num(e.x + e.w)}`);
    let x = e.x; const vx: string[] = [`M${num(x)} ${num(top)}V${num(bottom)}`];
    for (const c of e.columns) { x += c.w * scale; vx.push(`M${num(x)} ${num(top)}V${num(bottom)}`); }
    out.push(`<path d="${hx.join("")}${vx.join("")}" stroke="#6b7280" stroke-width="0.15" fill="none"/>`);
  }
  void data;
  return out.join("");
}

function body(e: DesignElement, d: Design, data: PrintData, page: number): string {
  const f = data.fields;
  switch (e.type) {
    case "text": return textSvg(e, f);
    case "barcode": return "";
    case "box": return e.fill ? `<rect x="${num(e.x)}" y="${num(e.y)}" width="${num(e.w)}" height="${num(e.h)}" fill="#000"/>` : `<rect x="${num(e.x + e.thickness / 2)}" y="${num(e.y + e.thickness / 2)}" width="${num(Math.max(0, e.w - e.thickness))}" height="${num(Math.max(0, e.h - e.thickness))}" fill="none" stroke="#000" stroke-width="${num(e.thickness)}"/>`;
    case "image": return `<image x="${num(e.x)}" y="${num(e.y)}" width="${num(e.w)}" height="${num(e.h)}" href="${esc((e as ImageEl).src)}" preserveAspectRatio="none"${e.threshold !== undefined ? ' style="filter:grayscale(1) contrast(1000%)"' : ""}/>`;
    case "table": return tableSvg(e, d, page, data.rows ?? [], f);
    case "rfid": return `<text x="1" y="${num(d.page.h - 1)}" font-size="2.6" fill="#2563eb" font-family="Arial">RFID ${esc(fill(e.gtin, f))} / ${esc(fill(e.serial, f))}</text>`;
  }
}

export interface SvgOptions { page?: number; /** Add data-id on each element and show hidden ones faintly (editor). */ editor?: boolean; border?: boolean }
/** One page of a design as an SVG sized in millimetres. This is the picture in the editor, in the preview and on paper. */
export function renderSvg(d: Design, data: PrintData, opts: SvgOptions = {}): string {
  const pages = pageCount(d, data.rows), page = Math.min(opts.page ?? 1, pages);
  const withPage = { ...data, fields: { ...data.fields, page, pages } };
  const parts: string[] = [];
  for (const e of d.elements) {
    if (e.hidden && !opts.editor) continue;
    if (!showOn(e, page, pages) && !opts.editor) continue;
    const faint = e.hidden ? ' opacity="0.25"' : opts.editor && !showOn(e, page, pages) ? ' opacity="0.3"' : "";
    if (e.type === "barcode") { parts.push(barcodeGroup(e, d, withPage.fields, !!opts.editor, faint)); continue; }
    const b = body(e, d, withPage, page);
    const sz = e.type === "rfid" ? { w: 0, h: 0 } : { w: e.w, h: e.h };
    const rot = e.rotation ? ` transform="rotate(${e.rotation} ${num(e.x + sz.w / 2)} ${num(e.y + sz.h / 2)})"` : "";
    parts.push(`<g${opts.editor ? ` data-id="${esc(e.id)}"` : ""}${rot}${faint}>${b}</g>`);
  }
  const frame = opts.border === false ? "" : `<rect width="${d.page.w}" height="${d.page.h}" fill="#fff" stroke="#9ca3af" stroke-width="0.2"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${d.page.w}mm" height="${d.page.h}mm" viewBox="0 0 ${d.page.w} ${d.page.h}" role="img">${frame}${parts.join("")}</svg>`;
}

/** A whole document ready for a normal printer: one SVG page per sheet, with the paper size set for the browser's print dialog. */
export function renderDocumentHtml(d: Design, data: PrintData): string {
  const pages = pageCount(d, data.rows);
  const sheets = Array.from({ length: pages }, (_, i) => `<section>${renderSvg(d, data, { page: i + 1, border: false })}</section>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.name)}</title><style>@page{size:${d.page.w}mm ${d.page.h}mm;margin:0}html,body{margin:0;padding:0}section{width:${d.page.w}mm;height:${d.page.h}mm;page-break-after:always;break-after:page;overflow:hidden}section:last-child{page-break-after:auto;break-after:auto}svg{display:block}</style></head><body>${sheets}</body></html>`;
}
