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

import { packReason, shortRef, toAdjustment, toReturn, toTransfer, unpackReason } from "@/lib/api-mappers";
describe("transfer, adjustment and return mappers", () => {
  it("keeps reason and note in one text and takes them apart again", () => {
    expect(unpackReason(packReason("Damaged goods", "forklift"))).toEqual({ reason: "Damaged goods", note: "forklift" });
    expect(unpackReason(packReason("Shrinkage"))).toEqual({ reason: "Shrinkage", note: undefined });
    expect(unpackReason("something else")).toEqual({ reason: "Data correction", note: "something else" });
    expect(shortRef("ADJ", "a1b2c3d4-0000-0000-0000-000000000000")).toBe("ADJ-A1B2C3D4");
  });
  it("maps an adjustment to before/after with value impact; a count uses the counted quantity", () => {
    const a = toAdjustment({ id: "a1b2c3d4-x", kind: "adjustment", delta: -3, systemQty: 10, reason: "Shrinkage — lost", status: "pending", sku: "S", name: "n", productId: "p", locationCode: "A", requestedBy: "Ann", unitCost: 2.5, createdAt: NOW }, "WH-ATL");
    expect(a).toMatchObject({ before: 10, after: 7, reason: "Shrinkage", note: "lost", valueImpact: -7.5, requestedBy: "Ann", status: "pending" });
    expect(toAdjustment({ id: "z", kind: "count", countedQty: 8, systemQty: 10, reason: "Cycle count", status: "approved", decidedBy: "Bob", createdAt: NOW }, "WH-ATL")).toMatchObject({ after: 8, approvedBy: "Bob", reason: "Cycle count" });
  });
  it("maps transfers and returns, tolerating unknown statuses", () => {
    expect(toTransfer({ number: "TR-1", type: "replenishment", status: "in_transit", fromCode: "A", toCode: "B", lines: [{ productId: "p", sku: "S", name: "n", quantity: 2 }], createdAt: NOW }, "WH-ATL")).toMatchObject({ id: "TR-1", type: "replenishment", status: "in_transit", fromLocation: "A", toLocation: "B" });
    expect(toTransfer({ number: "TR-2", status: "??", createdAt: NOW }, "WH-ATL").status).toBe("requested");
    const r = toReturn({ number: "RMA-1", orderNumber: "SO-1", customer: "C", status: "closed", closedAt: NOW, createdAt: NOW, lines: [{ productId: "p", quantity: 4, unitPrice: 9, receivedQty: 3, disposition: "restock" }] }, "WH-ATL");
    expect(r).toMatchObject({ id: "RMA-1", orderId: "SO-1", status: "closed" });
    expect(r.lines[0]).toMatchObject({ receivedQty: 3, disposition: "restock" });
  });
});

import { toCycleCount } from "@/lib/api-mappers";
it("maps a count sheet; an uncounted line stays undefined (blind count)", () => {
  const c = toCycleCount({ number: "CC-1", name: "Aisle A", status: "review", countedBy: "Ann", createdAt: NOW, lines: [{ inventoryId: "i", productId: "p", sku: "S", name: "n", locationCode: "A", expected: 10, counted: 8, unitCost: 2 }, { inventoryId: "j", expected: 5, counted: null }] }, "WH-ATL");
  expect(c).toMatchObject({ id: "CC-1", status: "review", assignedTo: "Ann" });
  expect(c.lines[0]).toMatchObject({ expected: 10, counted: 8 });
  expect(c.lines[1].counted).toBeUndefined();
});

import { toShipment, withShipments } from "@/lib/api-mappers";
it("maps shipments and copies live labels onto their orders", () => {
  const s = toShipment({ number: "SHP-1", orderNumber: "SO-1", carrier: "UPS", service: "Ground", cost: 12.5, transitDays: 3, status: "labelled", createdAt: NOW, cartons: [{ seq: 1, cartonCode: "BX", weightKg: 2.4, tracking: "1Z1", items: [{ productId: "p", quantity: 2 }] }, { seq: 2, weightKg: 1.1, tracking: "1Z2", items: [] }] }, "WH-ATL");
  expect(s).toMatchObject({ id: "SHP-1", orderId: "SO-1", status: "labelled", cost: 12.5 });
  const o = toOrder({ number: "SO-1", status: "allocated", lines: [] }, "WH-ATL", NOW), other = toOrder({ number: "SO-2", status: "new", lines: [] }, "WH-ATL", NOW);
  const [a, b] = withShipments([o, other], [s]);
  expect(a).toMatchObject({ carrier: "UPS", service: "Ground", trackingNumber: "1Z1", cartons: 2, weightKg: 3.5 });
  expect(b.trackingNumber).toBeUndefined();
  expect(withShipments([o], [{ ...s, status: "voided" }])[0].trackingNumber).toBeUndefined();
});

import { toAppointment, toInspection } from "@/lib/api-mappers";
it("maps dock appointments and inspections", () => {
  expect(toAppointment({ number: "APT-1", door: "D-01", direction: "outbound", carrier: "UPS", start: "2026-12-10T09:00:00Z", end: "2026-12-10T10:00:00Z", status: "checked_in" }, "WH-ATL")).toMatchObject({ id: "APT-1", door: "D-01", direction: "outbound", status: "checked_in", start: "2026-12-10T09:00:00.000Z" });
  expect(toAppointment({ number: "A", status: "??", start: NOW, end: NOW }, "WH-ATL").status).toBe("scheduled");
  const i = toInspection({ number: "QC-1", kind: "damage", inventoryId: "i", sku: "S", lot: "L", locationCode: "A", lotSize: 100, sampleSize: 8, acceptNumber: 1, defects: 2, critical: true, status: "failed", disposition: "quarantine", createdAt: NOW, inspector: "Ann" }, "WH-ATL");
  expect(i).toMatchObject({ id: "QC-1", kind: "damage", status: "failed", disposition: "quarantine", critical: true, inspector: "Ann", defects: 2 });
});
