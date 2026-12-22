/**
 * Turns the rows of a spreadsheet into orders. Every ERP exports differently, so the columns are guessed from their
 * titles and the person can correct the guess. Anything that cannot be used is counted and reported, never dropped in silence.
 */
import type { Line, Order } from "./engine.ts";

export type Cell = string | number | boolean | Date | null | undefined;

export const FIELDS = ["order", "customer", "date", "item", "qty", "price", "amount", "unitCost", "cost", "discount",
  "weight", "unitWeight", "charged", "courier", "paidOn", "days", "type"] as const;
export type Field = (typeof FIELDS)[number];
export type Mapping = Partial<Record<Field, number>>;

export const FIELD_LABELS: Record<Field, string> = {
  order: "Numero ordine", customer: "Cliente", date: "Data", item: "Articolo", qty: "Quantità", price: "Prezzo di un pezzo", amount: "Totale riga",
  unitCost: "Costo di un pezzo", cost: "Costo totale riga", discount: "Sconto %", weight: "Peso riga (kg)", unitWeight: "Peso di un pezzo (kg)",
  charged: "Trasporto pagato dal cliente", courier: "Costo del corriere", paidOn: "Data incasso", days: "Giorni di pagamento", type: "Tipo documento",
};

// Tried in this order: the specific titles come before the generic ones that they contain.
const PATTERNS: [Field, RegExp][] = [
  ["paidOn", /(data|dt).*(incass|pagament|saldo)|incassat[oa] il|pagat[oa] il|payment date|paid (on|date)/],
  ["days", /(giorni|gg).*(pag|incass)|days to pay|payment days/],
  ["courier", /costo.*(corriere|sped|trasp)|corriere|courier cost|freight cost/],
  ["charged", /(trasporto|spedizione).*(addebit|cliente|pagat|fattur)|(addebit|contribut).*(trasp|sped)|spese (di )?(trasp|sped)|^(trasporto|spedizione)$|shipping charge/],
  ["type", /^tipo( |$)|tipo doc|causale|document type/],
  ["unitWeight", /peso.*(unit|pezzo)|(unit).*(peso|weight)/],
  ["weight", /^peso|\bkg\b|weight/],
  ["discount", /sconto|^sc\b|discount/],
  ["unitCost", /(costo|acquisto).*(unit|pezzo|medio|ultimo|standard)|(unit|average|standard).*cost|prezzo.*acquisto|costo art|^costo$|^cost$|^costo netto$/],
  ["cost", /costo.*(tot|riga|venduto)|(tot|riga).*costo|total cost|valore.*(costo|acquisto)/],
  ["amount", /(importo|totale|valore|imponibile|netto).*(riga|merce|netto|vendita)|^(importo|imponibile|totale|netto|valore|venduto|fatturato|ricavo)$|^importo|line total|net amount|^amount|totale riga/],
  ["price", /prezzo|^pr\b|price|^listino|valore unit/],
  ["qty", /quantit|^q\.?t|^qta|pezzi|^colli$|^qty|quantity/],
  ["date", /^data|^dt\b|date/],
  ["customer", /ragione sociale|cliente|customer|intestatari|denominazione/],
  ["order", /(num|nr|n\.|n°|numero|cod).*(ord|doc|ddt|fatt|bolla)|^(ordine|documento|ddt|fattura|bolla|numero|n\.|nr\.?|num\.?)( |$)|order/],
  ["item", /articolo|prodotto|codice|descrizione|sku|item|product/],
];

const text = (c: Cell): string => (c === null || c === undefined ? "" : c instanceof Date ? c.toISOString() : String(c)).trim();
const norm = (c: Cell) => text(c).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[_/]+/g, " ").replace(/\s+/g, " ").trim();

export function guessMapping(header: Cell[]): Mapping {
  const titles = header.map(norm), map: Mapping = {}, used = new Set<number>();
  for (const [field, re] of PATTERNS) {
    if (map[field] !== undefined) continue;
    let hits = titles.map((t, i) => (t && !used.has(i) && re.test(t) ? i : -1)).filter((i) => i >= 0);
    // "Codice cliente" is not the customer's name when a name column exists, and it is never the item.
    if (field === "customer") { const named = hits.filter((i) => !/^(cod|id\b|p\.? ?iva)/.test(titles[i]!)); if (named.length) hits = named; }
    if (field === "item") hits = hits.filter((i) => !/client|forn|agent/.test(titles[i]!));
    if (field === "order") hits = hits.filter((i) => !/client|riga|agent|art/.test(titles[i]!));
    if (hits.length) { map[field] = hits[0]!; used.add(hits[0]!); }
  }
  return map;
}

/** Exports often start with a title and a few notes: the header is the row that looks most like one. */
export function findHeader(rows: Cell[][]): number {
  let best = 0, score = 0;
  rows.slice(0, 30).forEach((r, i) => {
    const n = Object.keys(guessMapping(r)).length;
    if (n > score) { best = i; score = n; }
  });
  return best;
}

export type NumberStyle = "comma" | "dot";

/** Whether a column writes 1.234,56 or 1,234.56, judged on the whole column. When in doubt it is Italian. */
export function numberStyle(cells: Cell[]): NumberStyle {
  for (const c of cells) {
    if (typeof c !== "string") continue;
    const t = c.replace(/[^\d.,]/g, "");
    if (/\.\d{3}.*,/.test(t) || /,\d{1,2}$/.test(t) || /,\d{4,}$/.test(t)) return "comma";
    if (/,\d{3}.*\./.test(t) || /\.\d{1,2}$/.test(t) || /\.\d{4,}$/.test(t)) return "dot";
  }
  return "comma";
}

export function parseNumber(c: Cell, style: NumberStyle): number | null {
  if (typeof c === "number") return Number.isFinite(c) ? c : null;
  if (typeof c !== "string") return null;
  let t = c.replace(/[\s  €$%'’]|eur|kg|pz\.?|nr\.?/gi, "");
  if (!t) return null;
  const negative = /^\(.*\)$/.test(t) || /^[-−]/.test(t) || /[-−]$/.test(t);
  t = t.replace(/[()\-−+]/g, "");
  t = style === "comma" ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  return negative ? -Number(t) : Number(t);
}

const iso = (y: number, m: number, d: number) => {
  if (y < 100) y += 2000;
  const x = new Date(Date.UTC(y, m - 1, d));
  return y > 1990 && y < 2100 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? x.toISOString().slice(0, 10) : "";
};

/** Months come second everywhere but in the United States: they are first only if a second number is over 12. */
export function monthFirst(cells: Cell[]): boolean {
  let first = false, second = false;
  for (const c of cells) {
    const m = typeof c === "string" && c.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/);
    if (!m) continue;
    if (+m[1]! > 12) first = true;
    if (+m[2]! > 12) second = true;
  }
  return second && !first;
}

export function parseDate(c: Cell, us = false): string {
  if (c instanceof Date) return Number.isNaN(c.getTime()) ? "" : c.toISOString().slice(0, 10);
  const t = text(c);
  if (/^\d{5}(\.\d+)?$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(+t) * 86_400_000).toISOString().slice(0, 10); // Excel's day number
  let m = t.match(/^(\d{4})[-/.]?(\d{2})[-/.]?(\d{2})(?!\d)/);
  if (m) return iso(+m[1]!, +m[2]!, +m[3]!);
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)/);
  if (m) return us ? iso(+m[3]!, +m[1]!, +m[2]!) : iso(+m[3]!, +m[2]!, +m[1]!);
  return "";
}

/** CSV with commas, semicolons or tabs, quoted fields and line breaks inside quotes. */
export function parseCsv(input: string): string[][] {
  const src = input.replace(/^﻿/, "");
  const sample = src.slice(0, 5000).replace(/"[^"]*"/g, "");
  const count = (d: string) => sample.split(d).length;
  const delimiter = [";", "\t", ","].reduce((a, b) => (count(b) > count(a) ? b : a));
  const rows: string[][] = [];
  let row: string[] = [], field = "", quoted = false;
  const endRow = () => { row.push(field); field = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!;
    if (quoted) {
      if (ch !== '"') field += ch;
      else if (src[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !field) quoted = true;
    else if (ch === delimiter) { row.push(field); field = ""; }
    else if (ch === "\n") endRow();
    else if (ch !== "\r") field += ch;
  }
  endRow();
  return rows;
}

/** Italian programs still save CSV in the old Windows encoding: read as UTF-8, and fall back when it is not. */
export function decode(bytes: ArrayBuffer | Uint8Array): string {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}

export interface ImportOptions { mapping: Mapping; headerRow: number; /** Goods margin assumed for lines with no cost. Null: leave those orders out. */ assumedMarginPct: number | null }
export interface ImportReport {
  orders: Order[];
  rows: number;
  /** Orders left out because the cost of the goods is missing. */
  withoutCost: number;
  /** Orders whose cost was assumed, not read. */
  assumedCost: number;
  skippedRows: { noCustomer: number; noAmount: number; totals: number };
  withoutDate: number;
  error: string | null;
}

const RETURN = /nota.*(cred|accred)|accredito|\breso\b|resi\b|credit note|return|^n\.?c\.?$|td04/i;

export function buildOrders(rows: Cell[][], o: ImportOptions): ImportReport {
  const { mapping: m } = o;
  const body = rows.slice(o.headerRow + 1).filter((r) => r.some((c) => text(c)));
  const report: ImportReport = { orders: [], rows: body.length, withoutCost: 0, assumedCost: 0, skippedRows: { noCustomer: 0, noAmount: 0, totals: 0 }, withoutDate: 0, error: null };
  if (m.customer === undefined) return { ...report, error: "Manca la colonna del cliente." };
  if (m.amount === undefined && (m.price === undefined || m.qty === undefined)) return { ...report, error: "Serve il totale della riga, oppure prezzo e quantità." };
  if (m.order === undefined && m.date === undefined) return { ...report, error: "Serve il numero dell'ordine, oppure almeno la data." };

  const column = (f: Field) => (m[f] === undefined ? [] : body.map((r) => r[m[f]!]));
  const styles = new Map(FIELDS.map((f) => [f, numberStyle(column(f))]));
  const us = { date: monthFirst(column("date")), paidOn: monthFirst(column("paidOn")) };
  const num = (r: Cell[], f: Field) => (m[f] === undefined ? null : parseNumber(r[m[f]!], styles.get(f)!));
  const str = (r: Cell[], f: Field) => (m[f] === undefined ? "" : text(r[m[f]!]).replace(/\s+/g, " "));

  interface Draft { id: string; customer: string; date: string; lines: (Line & { known: boolean })[]; weights: (number | null)[]; charged: number[]; courier: number[]; days: number | null; back: boolean }
  const drafts = new Map<string, Draft>();
  for (const r of body) {
    const customer = str(r, "customer"), id = str(r, "order"), date = m.date === undefined ? "" : parseDate(r[m.date], us.date);
    if (/^(totale|totali|total)\b/i.test(customer || id || text(r.find((c) => text(c))))) { report.skippedRows.totals++; continue; }
    if (!customer) { report.skippedRows.noCustomer++; continue; }
    const price = num(r, "price"), discount = num(r, "discount") ?? 0;
    let amount = num(r, "amount"), qty = num(r, "qty");
    if (amount === null && price !== null && qty !== null) amount = price * qty * (1 - discount / 100);
    if (amount === null) { report.skippedRows.noAmount++; continue; }
    qty ??= price ? amount / price : 1;
    const unit = num(r, "unitCost"), total = num(r, "cost");
    let cost = total ?? (unit === null ? null : unit * qty);
    if (cost !== null && amount < 0) cost = -Math.abs(cost);
    const back = m.type !== undefined && RETURN.test(str(r, "type"));

    const key = JSON.stringify([id || date, customer, back]);
    let d = drafts.get(key);
    if (!d) drafts.set(key, (d = { id: id || date, customer, date, lines: [], weights: [], charged: [], courier: [], days: null, back }));
    d.date ||= date;
    const known = cost !== null;
    d.lines.push({ item: str(r, "item") || `riga ${d.lines.length + 1}`, qty: Math.abs(qty), revenueCents: Math.round(amount * 100), costCents: Math.round((cost ?? 0) * 100), known });
    const w = num(r, "weight"), uw = num(r, "unitWeight");
    d.weights.push(w ?? (uw === null ? null : uw * Math.abs(qty)));
    for (const f of ["charged", "courier"] as const) { const v = num(r, f); if (v !== null) d[f].push(Math.round(v * 100)); }
    const paid = m.paidOn === undefined ? "" : parseDate(r[m.paidOn], us.paidOn);
    d.days ??= num(r, "days") ?? (paid && date ? Math.round((Date.parse(paid) - Date.parse(date)) / 86_400_000) : null);
  }

  // Order-level figures are either repeated on every line or written once.
  const once = (xs: number[]) => (xs.length > 1 && xs.every((x) => x === xs[0]) ? xs[0]! : xs.reduce((a, b) => a + b, 0));
  for (const d of drafts.values()) {
    const missing = d.lines.some((l) => !l.known);
    if (missing && o.assumedMarginPct === null) { report.withoutCost++; continue; }
    if (missing) report.assumedCost++;
    const lines = d.lines.map(({ known, ...l }) => (known ? l : { ...l, costCents: Math.round(l.revenueCents * (1 - o.assumedMarginPct! / 100)) }));
    if (!d.date) report.withoutDate++;
    report.orders.push({
      id: d.id, customer: d.customer, date: d.date, lines,
      weightKg: d.weights.every((w) => w !== null) ? d.weights.reduce((a, b) => a! + b!, 0) : null,
      chargedCents: d.charged.length ? once(d.charged) : 0, courierCents: d.courier.length ? once(d.courier) : null,
      daysToPay: d.days === null ? null : Math.max(0, d.days), isReturn: d.back || lines.reduce((a, l) => a + l.revenueCents, 0) < 0,
    });
  }
  return report;
}

/** Orders with no payment date take the customer's own average, so a late payer stays a late payer. */
export function fillPaymentDays(orders: Order[]): Order[] {
  const seen = new Map<string, { total: number; n: number }>();
  for (const o of orders) if (o.daysToPay != null && !o.isReturn) {
    const x = seen.get(o.customer) ?? { total: 0, n: 0 };
    x.total += o.daysToPay; x.n++; seen.set(o.customer, x);
  }
  return orders.map((o) => {
    const x = seen.get(o.customer);
    return o.daysToPay == null && x ? { ...o, daysToPay: Math.round(x.total / x.n) } : o;
  });
}
