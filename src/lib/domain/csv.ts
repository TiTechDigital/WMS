import type { Product } from "@/types";

/** RFC 4180-style parser: quoted fields, escaped quotes, CRLF, embedded newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQ = false;
  const src = text.replace(/^﻿/, "");
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQ) {
      if (ch === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cur += ch;
  }
  row.push(cur);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

export const PRODUCT_COLUMNS = ["sku", "name", "barcode", "unitCost", "unitPrice", "minStock", "maxStock", "weightKg"] as const;
export interface ImportRow { line: number; sku: string; values: Partial<Product>; errors: string[]; action: "create" | "update" | "invalid" }

/** Validate rows against the catalog. Nothing is applied here: callers apply only the valid rows. */
export function validateProductCsv(text: string, existingSkus: Set<string>): { rows: ImportRow[]; fatal?: string } {
  const data = parseCsv(text);
  if (data.length === 0) return { rows: [], fatal: "The file is empty." };
  const header = data[0].map((h) => h.trim());
  const missing = PRODUCT_COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) return { rows: [], fatal: `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}` };
  const idx = Object.fromEntries(PRODUCT_COLUMNS.map((c) => [c, header.indexOf(c)])) as Record<(typeof PRODUCT_COLUMNS)[number], number>;
  const seen = new Set<string>();
  const rows = data.slice(1).map((r, i): ImportRow => {
    const get = (c: (typeof PRODUCT_COLUMNS)[number]) => (r[idx[c]] ?? "").trim();
    const errors: string[] = [];
    const sku = get("sku").toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{1,31}$/.test(sku)) errors.push("SKU must be 2–32 letters, digits or dashes.");
    else if (seen.has(sku)) errors.push("Duplicate SKU in this file.");
    seen.add(sku);
    if (!get("name")) errors.push("Name is required.");
    const num = (c: (typeof PRODUCT_COLUMNS)[number], int = false) => {
      const v = get(c);
      const n = Number(v);
      if (v === "" || !Number.isFinite(n) || n < 0 || (int && !Number.isInteger(n))) { errors.push(`${c} must be ${int ? "a whole number" : "a number"} ≥ 0.`); return 0; }
      return n;
    };
    const unitCost = num("unitCost"), unitPrice = num("unitPrice"), minStock = num("minStock", true), maxStock = num("maxStock", true), weightKg = num("weightKg");
    if (maxStock < minStock) errors.push("maxStock must be at least minStock.");
    if (get("barcode") && !/^\d{8,14}$/.test(get("barcode"))) errors.push("Barcode must be 8–14 digits.");
    return { line: i + 2, sku, errors, action: errors.length ? "invalid" : existingSkus.has(sku) ? "update" : "create", values: { sku, name: get("name"), barcode: get("barcode"), unitCost, unitPrice, minStock, maxStock, weightKg } };
  });
  return { rows };
}
