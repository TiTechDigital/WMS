/** GS1 barcode handling: check digits and the Application Identifiers a warehouse cares about (GTIN, lot, expiry, serial, SSCC, count). */

const GS = "\x1d";

/** The GS1 mod-10 check digit for `body` (the number without its last digit). */
export function checkDigit(body: string): number {
  let sum = 0;
  for (let i = 0; i < body.length; i++) sum += Number(body[body.length - 1 - i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10;
}

/** True when `code` is an EAN-8, UPC-A, EAN-13, GTIN-14 or SSCC (18 digits) with a correct check digit. */
export function hasValidCheckDigit(code: string): boolean {
  if (!/^\d+$/.test(code) || ![8, 12, 13, 14, 18].includes(code.length)) return false;
  return checkDigit(code.slice(0, -1)) === Number(code.slice(-1));
}

/** Lengths of the AIs we read. Fixed lengths have no separator after them; variable ones end at a group separator or the end. */
const FIXED: Record<string, number> = { "00": 18, "01": 14, "02": 14, "11": 6, "13": 6, "15": 6, "16": 6, "17": 6, "20": 2 };
const VARIABLE: Record<string, number> = { "10": 20, "21": 20, "30": 8, "37": 8, "240": 30, "241": 30, "400": 30 };

export interface Gs1 {
  gtin?: string;
  sscc?: string;
  lot?: string;
  serial?: string;
  /** ISO date (yyyy-mm-dd). A day of 00 means the end of that month. */
  expiry?: string;
  bestBefore?: string;
  quantity?: number;
}

function ymd(v: string): string | undefined {
  const yy = Number(v.slice(0, 2)), mm = Number(v.slice(2, 4)), dd = Number(v.slice(4, 6));
  if (mm < 1 || mm > 12) return undefined;
  const year = 2000 + yy;
  const day = dd === 0 ? new Date(Date.UTC(year, mm, 0)).getUTCDate() : dd;
  if (day > 31) return undefined;
  return `${year}-${String(mm).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Reads a GS1 element string, with or without a leading symbology identifier ("]C1"), with group separators (ASCII 29), or in the
 * printed form with brackets: "(01)09506000134352(17)261231(10)LOT42". Returns null when the text is not GS1 data.
 */
export function parseGs1(raw: string): Gs1 | null {
  const s = raw.trim().replace(/^\](C1|d2|Q3)/, "");
  const out: Gs1 = {};
  let found = 0;
  const set = (ai: string, v: string) => {
    found++;
    if (ai === "01" || ai === "02") out.gtin = v;
    else if (ai === "00") out.sscc = v;
    else if (ai === "10") out.lot = v;
    else if (ai === "21") out.serial = v;
    else if (ai === "17") out.expiry = ymd(v);
    else if (ai === "15") out.bestBefore = ymd(v);
    else if (ai === "37") out.quantity = Number(v);
    else if (ai === "30") out.quantity = Number(v);
  };
  if (s.startsWith("(")) {
    const re = /\((\d{2,4})\)([^(]*)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) set(m[1], m[2]);
    if (out.gtin && !hasValidCheckDigit(out.gtin)) return null;
    return found ? out : null;
  }
  // A plain run of digits is a normal barcode, not GS1 element data, unless it starts with a 14-digit GTIN AI and is longer.
  if (/^\d+$/.test(s) && s.length <= 14) return null;
  let i = 0;
  while (i < s.length) {
    if (s[i] === GS) { i++; continue; }
    const ai = [2, 3].map((n) => s.slice(i, i + n)).find((a) => a in FIXED || a in VARIABLE);
    if (!ai) return found ? out : null;
    i += ai.length;
    if (ai in FIXED) {
      const v = s.slice(i, i + FIXED[ai]);
      if (v.length < FIXED[ai]) return found ? out : null;
      set(ai, v);
      i += FIXED[ai];
    } else {
      let end = s.indexOf(GS, i);
      if (end < 0) end = Math.min(s.length, i + VARIABLE[ai]);
      set(ai, s.slice(i, end));
      i = end;
    }
  }
  if (out.gtin && !hasValidCheckDigit(out.gtin)) return null;
  return found ? out : null;
}
