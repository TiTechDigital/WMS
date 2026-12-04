import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { knownLots, recallCsv, traceLot } from "@/lib/domain/trace";
import type { InboundShipment, InventoryRecord, Order } from "@/types";

const inv = (o: Partial<InventoryRecord>) => ({ id: "i1", sku: "S1", lot: "L1", locationCode: "A", total: 5, ...o }) as InventoryRecord;
const ord = (id: string, status: string, lot: string, qty: number, cust = "c1"): Order => ({ id, status, customerId: cust, customerName: `Cust ${cust}`, shippedAt: status === "shipped" ? "2026-11-01T00:00:00Z" : undefined, lines: [{ sku: "S1", lot, quantity: qty }] }) as unknown as Order;
const asn = (lot: string, received: number, damaged = 0): InboundShipment => ({ id: "ASN-1", supplierName: "Sup", completedAt: "2026-10-01T00:00:00Z", lines: [{ sku: "S1", lot, received, damaged }] }) as unknown as InboundShipment;

describe("traceLot", () => {
  it("follows a lot from receipt to stock to customers, case-insensitively", () => {
    const t = traceLot("l1", { inventory: [inv({}), inv({ id: "i2", lot: "OTHER" })], inbound: [asn("L1", 20, 2)], orders: [ord("O1", "shipped", "L1", 4), ord("O2", "picking", "L1", 3), ord("O3", "cancelled", "L1", 9), ord("O4", "shipped", "OTHER", 7), ord("O5", "shipped", "L1", 6, "c2")] });
    expect(t.received).toHaveLength(1);
    expect(t.totals).toEqual({ received: 18, onHand: 5, dispatched: 10, inProcess: 3 });
    expect(t.dispatched.map((x) => x.orderId).sort()).toEqual(["O1", "O2", "O5"]); // cancelled and other lots excluded
    expect(t.customers).toEqual([{ customerId: "c2", customer: "Cust c2", units: 6 }, { customerId: "c1", customer: "Cust c1", units: 4 }]);
    expect(t.skus).toEqual(["S1"]);
  });
  it("returns empty results for an unknown lot", () => {
    const t = traceLot("NOPE", { inventory: [inv({})], inbound: [], orders: [] });
    expect(t.totals).toEqual({ received: 0, onHand: 0, dispatched: 0, inProcess: 0 });
    expect(t.customers).toEqual([]);
  });
  it("ignores empty stock and exports a quoted CSV", () => {
    const t = traceLot("L1", { inventory: [inv({ total: 0 })], inbound: [], orders: [{ ...ord("O1", "shipped", "L1", 1), customerName: 'A "Q", Inc' } as Order] });
    expect(t.onHand).toEqual([]);
    expect(recallCsv(t)).toContain('"A ""Q"", Inc"');
  });
  it("seeded data has shipped lots that can be traced to customers", () => {
    const s = getSeed();
    const lots = knownLots(s.inventory.filter((r) => r.warehouseId === "WH-ATL"));
    const traced = lots.map((l) => traceLot(l, s)).filter((t) => t.customers.length > 0);
    expect(traced.length).toBeGreaterThan(0);
    for (const t of traced) expect(t.customers.reduce((x, c) => x + c.units, 0)).toBe(t.totals.dispatched);
  });
});
