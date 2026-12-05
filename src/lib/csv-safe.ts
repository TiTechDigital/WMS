/**
 * CSV formula-injection defence. A spreadsheet treats a cell that starts with = + - @ (or a tab / carriage return) as a formula,
 * so a product or customer named `=HYPERLINK(...)` would run when someone opens the export. Text like that gets a leading
 * apostrophe, which spreadsheets show as plain text and hide. Real numbers (type number, or text such as "-12.5") are untouched.
 *
 * Round trip: an exported cell now reads `'=1+1`. The product importer does not strip the apostrophe, because that
 * would also strip one a person typed on purpose; a re-imported name keeps it and is visible, not executable.
 */
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;
// Whitespace, control and invisible characters that some spreadsheets skip before deciding whether a cell is a formula.
const LEADING_NOISE = new RegExp("^[\\s\\u0000-\\u001f\\u007f\\u00a0\\u1680\\u180e\\u2000-\\u200f\\u2028-\\u202f\\u205f-\\u2064\\u3000\\ufeff]+");
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?$/;

export function neutraliseFormula(value: unknown): string {
  const s = String(value ?? "");
  if (typeof value === "number" || s === "") return s;
  if (PLAIN_NUMBER.test(s)) return s;
  if (/^[\t\r]/.test(s)) return `'${s}`; // a leading tab or CR is never legitimate data
  const rest = s.replace(LEADING_NOISE, "");
  return FORMULA_START.test(rest) ? `'${s}` : s;
}

/** One CSV cell: formula-safe, and quoted when it holds a comma, quote or line break. */
export function csvCell(value: unknown): string {
  const s = neutraliseFormula(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Same, but always quoted (the invoice and recall exports quote their text columns). */
export const csvQuoted = (value: unknown): string => `"${neutraliseFormula(value).replace(/"/g, '""')}"`;
