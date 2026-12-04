import { describe, expect, it } from "vitest";
import { toInventory, toLocation, toProduct } from "@/lib/api-mappers";

const NOW = "2026-11-06T14:30:00.000Z";
describe("api mappers", () => {
  it("maps a product with defaults for fields the server does not model", () => {
    const p = toProduct({ id: "p1", sku: "A-1", name: "A", unitCost: 2.5, minStock: 5, maxStock: 50, status: "weird" }, NOW);
    expect(p).toMatchObject({ id: "p1", sku: "A-1", uom: "EA", unitsPerCase: 1, status: "active", minStock: 5, unitCost: 2.5 });
  });
  it("splits a location code into zone, aisle, rack, shelf and bin", () => {
    expect(toLocation({ id: "l", code: "A-01-02-B-03", type: "bulk", capacity: 90 }, "WH-ATL", 12, NOW)).toMatchObject({ zone: "A", aisle: "01", rack: "02", shelf: "B", bin: "03", occupied: 12, capacity: 90, type: "bulk" });
    expect(toLocation({ id: "l", code: "A-01", type: "x" }, "WH-ATL", 0, NOW).bin).toBe("");
  });
  it("derives available and stock status, and ignores unknown holds", () => {
    const p = toProduct({ id: "p", sku: "S", name: "n", minStock: 10, maxStock: 100 }, NOW);
    const r = toInventory({ id: "i", productId: "p", locationId: "l", sku: "S", name: "n", locationCode: "A", lot: "L", total: 8, reserved: 3, hold: "quarantine", expiresAt: "2027-01-01T00:00:00Z" }, "WH-ATL", p, NOW);
    expect(r).toMatchObject({ available: 5, reserved: 3, total: 8, hold: "quarantine", status: "low_stock", expiresAt: "2027-01-01T00:00:00.000Z" });
    expect(toInventory({ id: "i", total: 1, reserved: 5, hold: "bogus" }, "WH-ATL", undefined, NOW)).toMatchObject({ available: 0, hold: undefined });
  });
});

import { toInbound, toOrder } from "@/lib/api-mappers";
describe("order and inbound mappers", () => {
  it("shows a picked order as ready to ship, with lines marked picked", () => {
    const o = toOrder({ id: "u", number: "SO-1", customer: "Acme", status: "picked", lines: [{ productId: "p", sku: "S", name: "n", quantity: 3, unitPrice: 2 }] }, "WH-ATL", NOW);
    expect(o).toMatchObject({ id: "SO-1", customerName: "Acme", status: "ready_to_ship" });
    expect(o.lines[0]).toMatchObject({ quantity: 3, picked: 3, packed: 3, unitPrice: 2 });
    expect(toOrder({ number: "SO-2", status: "allocated", lines: [{ quantity: 1 }] }, "WH-ATL", NOW).lines[0].picked).toBe(0);
    expect(toOrder({ number: "SO-3", status: "weird" }, "WH-ATL", NOW).status).toBe("new");
  });
  it("maps ASN status and quantities", () => {
    const i = toInbound({ number: "ASN-1", supplier: "S", status: "received", lines: [{ productId: "p", sku: "S", name: "n", expected: 10, received: 9 }] }, "WH-ATL", NOW);
    expect(i).toMatchObject({ id: "ASN-1", status: "completed", supplierName: "S" });
    expect(i.lines[0]).toMatchObject({ expected: 10, received: 9, damaged: 0 });
  });
});
