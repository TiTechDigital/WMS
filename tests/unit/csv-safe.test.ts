import { describe, expect, it } from "vitest";
import { csvCell, csvQuoted, neutraliseFormula } from "@/lib/csv-safe";
import { toCsv } from "@/lib/csv";
import { invoiceCsv, DEFAULT_RATE_CARD, buildInvoice } from "@/lib/domain/billing";
import { parseCsv } from "@/lib/domain/csv";
import { recallCsv } from "@/lib/domain/trace";
import type { Invoice } from "@/types";

describe("formula neutralisation", () => {
  it.each([
    "=1+1", "=HYPERLINK(\"http://evil\",\"x\")", "+SUM(A1)", "-2+3", "@SUM(A1)", "\t=1+1", "\r=1+1",
    " =1+1", "   +cmd|' /C calc'!A0", " =1+1", "​=1+1", "﻿=1+1", "\n=1+1", "　@x", "＝1+1", "＠x",
  ])("prefixes %j so it cannot run", (v) => {
    const out = neutraliseFormula(v);
    expect(out).toBe(`'${v}`);
    expect(out.startsWith("'")).toBe(true);
  });

  it.each(["Widget", "Acme Ltd", "12", "-12", "+5", "3.14", "-0.5", "", "O'Brien", "a=b", "100% cotton", "x-y", "email@acme.test", "\"quoted\"", "Café ünïcode 日本"])(
    "leaves ordinary data alone: %j", (v) => expect(neutraliseFormula(v)).toBe(v));

  it("never touches real numbers, even negative ones", () => {
    expect(neutraliseFormula(-5)).toBe("-5");
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell(0.25)).toBe("0.25");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("still quotes commas, quotes and line breaks, and escapes quotes", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('he said "hi"')).toBe('"he said ""hi"""');
    expect(csvCell("l1\nl2")).toBe('"l1\nl2"');
    expect(csvCell("=A1,B1")).toBe('"\'=A1,B1"');
    expect(csvQuoted("=1+1")).toBe("\"'=1+1\"");
  });
});

describe("exports", () => {
  it("table export (product, customer, warehouse names) is safe and still parses back", () => {
    const rows = [
      { sku: "A-1", name: "=cmd|' /C calc'!A0", customer: "@Acme", warehouse: "+Atlanta, GA", qty: -4, note: "ok" },
      { sku: "B-2", name: "Normal item", customer: "Acme Ltd", warehouse: "Atlanta", qty: 7, note: "He said \"hi\"" },
    ];
    const csv = toCsv(rows);
    const back = parseCsv(csv);
    expect(back[0]).toEqual(["sku", "name", "customer", "warehouse", "qty", "note"]);
    expect(back[1]).toEqual(["A-1", "'=cmd|' /C calc'!A0", "'@Acme", "'+Atlanta, GA", "-4", "ok"]);
    expect(back[2]).toEqual(["B-2", "Normal item", "Acme Ltd", "Atlanta", "7", 'He said "hi"']);
    for (const r of back.slice(1)) for (const c of r) expect(/^[=+@]/.test(c)).toBe(false);
  });

  it("invoice export neutralises a hostile line description", () => {
    const inv = { id: "INV-1", customerId: "c", customerName: "x", from: "2026-01-01", to: "2026-01-31", orderIds: [], subtotal: 1, tax: 0, total: 1, status: "issued", createdAt: "2026-02-01",
      lines: [{ description: "=HYPERLINK(\"http://evil\")", quantity: 1, rate: 1, amount: 1 }] } as Invoice;
    expect(invoiceCsv(inv)).toContain("\"'=HYPERLINK(");
    expect(invoiceCsv(inv)).not.toMatch(/^"?=/m);
    void DEFAULT_RATE_CARD; void buildInvoice;
  });

  it("recall export neutralises customer and SKU", () => {
    const out = recallCsv({ dispatched: [{ orderId: "SO-1", customer: "=EVIL()", sku: "@x", quantity: 2, status: "shipped", shippedAt: null }] } as never);
    expect(out).toContain("\"'=EVIL()\"");
    expect(out).toContain(",'@x,");
  });
});
