import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";
import type { Invoice } from "@/types";

const original = CURRENT_USER.role;
afterEach(() => void (CURRENT_USER.role = original));

describe("invoices", () => {
  const firstBillable = (r: ReturnType<typeof renderStore>["result"]) => {
    const o = r.current.all.orders.find((x) => x.shippedAt)!;
    return { customerId: o.customerId, day: o.shippedAt!.slice(0, 10) };
  };
  it("invoices shipped orders once: a second run for the same period finds nothing", () => {
    const { result } = renderStore();
    const { customerId, day } = firstBillable(result);
    let first: Invoice | string | undefined;
    act(() => { first = result.current.actions.generateInvoice(customerId, day, day); });
    expect(typeof first).toBe("object");
    const inv = first as Invoice;
    expect(inv.orderIds.length).toBeGreaterThan(0);
    act(() => { expect(result.current.actions.generateInvoice(customerId, day, day)).toMatch(/No shipped, unbilled/); });
    act(() => void result.current.actions.setInvoiceStatus(inv.id, "void"));
    act(() => { expect(typeof result.current.actions.generateInvoice(customerId, day, day)).toBe("object"); }); // voiding frees the orders
  });
  it("paid invoices cannot be voided or reopened", () => {
    const { result } = renderStore();
    const { customerId, day } = firstBillable(result);
    act(() => void result.current.actions.generateInvoice(customerId, day, day));
    const id = result.current.invoices[0].id;
    act(() => void result.current.actions.setInvoiceStatus(id, "paid"));
    act(() => void result.current.actions.setInvoiceStatus(id, "void"));
    expect(result.current.invoices[0].status).toBe("paid");
  });
  it("rejects bad input and enforces the Manager role", () => {
    const { result } = renderStore();
    act(() => { expect(result.current.actions.generateInvoice("nope", "2026-01-01", "2026-01-02")).toBe("Unknown customer."); });
    act(() => { expect(result.current.actions.generateInvoice(result.current.customers[0].id, "2026-02-01", "2026-01-01")).toMatch(/not be before/); });
    act(() => { expect(result.current.actions.setRateCard({ ...result.current.rateCard, perUnit: -5 }).length).toBe(1); });
    expect(result.current.rateCard.perUnit).toBeGreaterThanOrEqual(0);
    CURRENT_USER.role = "Supervisor";
    act(() => { expect(result.current.actions.setRateCard({ ...result.current.rateCard, perUnit: 1 })).toBeUndefined(); });
    expect(result.current.rateCard.perUnit).not.toBe(1);
  });
});

describe("product import", () => {
  it("creates new SKUs and updates existing ones without duplicating", () => {
    const { result } = renderStore();
    const existing = result.current.products[0];
    const n = result.current.products.length;
    act(() => { expect(result.current.actions.importProducts([{ sku: "IMP-1", values: { name: "Imported", unitCost: 3, unitPrice: 6, minStock: 1, maxStock: 9 } }, { sku: existing.sku.toUpperCase(), values: { name: "Renamed", unitPrice: 99 } }])).toEqual({ created: 1, updated: 1 }); });
    expect(result.current.products).toHaveLength(n + 1);
    expect(result.current.products.find((p) => p.id === existing.id)).toMatchObject({ name: "Renamed", unitPrice: 99, sku: existing.sku });
    expect(result.current.products.find((p) => p.sku === "IMP-1")).toMatchObject({ unitCost: 3, status: "active" });
  });
  it("viewers cannot import", () => {
    CURRENT_USER.role = "Viewer";
    const { result } = renderStore();
    const n = result.current.products.length;
    act(() => { expect(result.current.actions.importProducts([{ sku: "X-1", values: {} }])).toBeUndefined(); });
    expect(result.current.products).toHaveLength(n);
  });
});
