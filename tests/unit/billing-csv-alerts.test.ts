import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { DEFAULT_RATE_CARD, billableOrders, buildInvoice, invoiceCsv, money, validateRateCard } from "@/lib/domain/billing";
import { parseCsv, validateProductCsv } from "@/lib/domain/csv";
import { evaluateAlerts, expiryBuckets } from "@/lib/domain/alerts";
import { DEFAULT_RULES } from "@/lib/domain/rules";
import { REFERENCE_NOW } from "@/lib/constants";
import type { Order } from "@/types";

const o = (id: string, lines: number, qty: number, cartons: number, shippedAt = "2026-11-03T10:00:00Z", customerId = "c1"): Order =>
  ({ id, customerId, shippedAt, status: "shipped", cartons, lines: Array.from({ length: lines }, () => ({ quantity: qty })) }) as unknown as Order;

describe("billing", () => {
  const card = { ...DEFAULT_RATE_CARD, minimumCharge: 0, freightMarkupPct: 10 };
  it("sums picks, units, cartons and marked-up freight to the cent", () => {
    const inv = buildInvoice({ id: "c1", name: "ACME" }, [o("A", 2, 5, 1), o("B", 1, 3, 2)], [{ orderId: "A", cost: 20, status: "labelled" } as never, { orderId: "B", cost: 10, status: "voided" } as never], card, "2026-11-01", "2026-11-05", "INV-1", "now")!;
    expect(inv.lines.map((l) => l.quantity)).toEqual([3, 13, 3, 1]);
    expect(inv.lines[3].amount).toBe(22); // only labelled freight, +10%
    expect(inv.subtotal).toBe(money(3 * 0.45 + 13 * 0.12 + 3 * 0.85 + 22));
    expect(inv.total).toBe(inv.subtotal + inv.tax);
    expect(inv.lines.reduce((t, l) => t + l.amount, 0)).toBeCloseTo(inv.subtotal, 2);
  });
  it("applies the minimum charge and tax, and returns null with nothing to bill", () => {
    const inv = buildInvoice({ id: "c1", name: "A" }, [o("A", 1, 1, 1)], [], { ...DEFAULT_RATE_CARD, taxPct: 10 }, "a", "b", "I", "n")!;
    expect(inv.subtotal).toBe(25);
    expect(inv.tax).toBe(2.5);
    expect(inv.total).toBe(27.5);
    expect(buildInvoice({ id: "c1", name: "A" }, [], [], DEFAULT_RATE_CARD, "a", "b", "I", "n")).toBeNull();
  });
  it("selects only this customer's shipped, unbilled orders in the period (inclusive of the last day)", () => {
    const orders = [o("in", 1, 1, 1), o("late", 1, 1, 1, "2026-11-05T23:00:00Z"), o("out", 1, 1, 1, "2026-11-06T00:00:01Z"), o("other", 1, 1, 1, undefined, "c2"), o("done", 1, 1, 1)];
    const ids = billableOrders(orders, "c1", "2026-11-01", "2026-11-05", new Set(["done"])).map((x) => x.id);
    expect(ids).toEqual(["in", "late"]);
  });
  it("validates rate cards and exports CSV with quoting", () => {
    expect(validateRateCard(DEFAULT_RATE_CARD)).toEqual([]);
    expect(validateRateCard({ ...DEFAULT_RATE_CARD, perUnit: -1, freightMarkupPct: 500 }).length).toBe(2);
    const inv = buildInvoice({ id: "c", name: "A" }, [o("A", 1, 1, 1)], [], DEFAULT_RATE_CARD, "a", "b", "I", "n")!;
    inv.lines[0].description = 'He said "hi", ok';
    expect(invoiceCsv(inv)).toContain('"He said ""hi"", ok"');
  });
});

describe("csv", () => {
  it("parses quotes, escaped quotes, CRLF and embedded newlines", () => {
    expect(parseCsv('a,b\r\n"x,1","he said ""y"""\r\n"l1\nl2",z\r\n\r\n')).toEqual([["a", "b"], ["x,1", 'he said "y"'], ["l1\nl2", "z"]]);
    expect(parseCsv("﻿a,b")).toEqual([["a", "b"]]);
  });
  const head = "sku,name,barcode,unitCost,unitPrice,minStock,maxStock,weightKg";
  it("classifies create/update/invalid and reports every problem with its line", () => {
    const csv = [head, "new-1,New,12345678,1,2,5,10,0.5", "old-1,Old,,1,2,5,10,0.5", "bad,,abc,-1,x,10,5,1", "new-1,Dup,,1,2,1,2,1"].join("\n");
    const { rows } = validateProductCsv(csv, new Set(["OLD-1"]));
    expect(rows.map((r) => r.action)).toEqual(["create", "update", "invalid", "invalid"]);
    expect(rows[2].line).toBe(4);
    expect(rows[2].errors.length).toBeGreaterThanOrEqual(4);
    expect(rows[3].errors).toContain("Duplicate SKU in this file.");
  });
  it("rejects missing columns and empty files", () => {
    expect(validateProductCsv("sku,name\nA,B", new Set()).fatal).toMatch(/Missing columns: barcode/);
    expect(validateProductCsv("", new Set()).fatal).toMatch(/empty/);
  });
});

describe("alerts", () => {
  const s = getSeed();
  const alerts = evaluateAlerts({ inventory: s.inventory, products: s.products, orders: s.orders, rules: DEFAULT_RULES.alerts, now: REFERENCE_NOW, warehouseId: "WH-ATL" });
  it("produces sorted alerts, critical first, all linking somewhere", () => {
    expect(alerts.length).toBeGreaterThan(0);
    const rank = { critical: 0, warning: 1, info: 2 };
    expect(alerts.map((a) => rank[a.severity])).toEqual([...alerts.map((a) => rank[a.severity])].sort());
    expect(alerts.every((a) => a.href.startsWith("/") && a.title)).toBe(true);
    expect(new Set(alerts.map((a) => a.id)).size).toBe(alerts.length);
  });
  it("a wider expiry window never produces fewer expiry alerts", () => {
    const n = (d: number) => evaluateAlerts({ inventory: s.inventory, products: s.products, orders: [], rules: { ...DEFAULT_RULES.alerts, expiryDays: d }, now: REFERENCE_NOW, warehouseId: "WH-ATL" }).filter((a) => a.kind === "expiring").length;
    expect(n(120)).toBeGreaterThanOrEqual(n(30));
  });
  it("expiry buckets add up to total stock value", () => {
    const b = expiryBuckets(s.inventory, s.products, REFERENCE_NOW, "WH-ATL");
    const cost = new Map(s.products.map((p) => [p.id, p.unitCost]));
    const value = s.inventory.filter((r) => r.warehouseId === "WH-ATL" && r.total > 0).reduce((t, r) => t + r.total * (cost.get(r.productId) ?? 0), 0);
    expect(Object.values(b).reduce((t, v) => t + v, 0)).toBeGreaterThan(value - 10);
    expect(Object.values(b).reduce((t, v) => t + v, 0)).toBeLessThan(value + 10);
  });
});
