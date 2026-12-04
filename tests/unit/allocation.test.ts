import { describe, expect, it } from "vitest";
import { allocateOrder, applyReservations, consumeReservations } from "@/lib/domain/allocation";
import { daysToExpiry, isExpired, isExpiring, isSellable } from "@/lib/domain/expiry";
import { DEFAULT_RULES, validateRules } from "@/lib/domain/rules";
import type { InventoryRecord, Location, Order } from "@/types";

const NOW = new Date("2026-11-06T14:30:00Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86400000).toISOString();
const rec = (o: Partial<InventoryRecord> & { id: string }): InventoryRecord => ({
  warehouseId: "WH-ATL", productId: "p1", sku: "SKU1", productName: "Thing", category: "Electronics" as never, locationId: o.id, locationCode: `ATL-A-${o.id}`, lot: `L-${o.id}`,
  available: 0, reserved: 0, total: 10, status: "in_stock", updatedAt: "", ...o,
});
const loc = (code: string, type: Location["type"] = "pick-bin", status: Location["status"] = "active"): Location => ({ id: code, code, warehouseId: "WH-ATL", zone: "A", aisle: "", rack: "", shelf: "", bin: "", type, capacity: 100, occupied: 0, status, productIds: [], lastCountedAt: "" });
const order = (qty: number): Pick<Order, "warehouseId" | "lines"> => ({ warehouseId: "WH-ATL", lines: [{ productId: "p1", sku: "SKU1", productName: "Thing", locationCode: "", quantity: qty, picked: 0, packed: 0, unitPrice: 5 }] });
const rules = DEFAULT_RULES.allocation;
const locs = ["a", "b", "c", "d"].map((c) => loc(`ATL-A-${c}`));

describe("FEFO allocation", () => {
  it("takes the earliest expiry first, no-expiry last", () => {
    const inv = [rec({ id: "a", expiresAt: day(90) }), rec({ id: "b", expiresAt: day(20) }), rec({ id: "c" })];
    const r = allocateOrder(order(12), inv, locs, rules, NOW);
    expect(r.reservations.map((x) => [x.inventoryId, x.quantity])).toEqual([["b", 10], ["a", 2]]);
    expect(r.complete).toBe(true);
  });
  it("never allocates held, expired or short-dated stock", () => {
    const inv = [rec({ id: "a", hold: "quarantine" }), rec({ id: "b", expiresAt: day(-1) }), rec({ id: "c", expiresAt: day(3) }), rec({ id: "d", expiresAt: day(60) })];
    const r = allocateOrder(order(5), inv, locs, rules, NOW);
    expect(r.reservations.map((x) => x.inventoryId)).toEqual(["d"]);
  });
  it("skips blocked locations and respects existing reservations", () => {
    const inv = [rec({ id: "a", reserved: 8 }), rec({ id: "b" })];
    const l = [loc("ATL-A-a"), loc("ATL-A-b", "pick-bin", "blocked")];
    const r = allocateOrder(order(5), inv, l, rules, NOW);
    expect(r.reservations).toEqual([expect.objectContaining({ inventoryId: "a", quantity: 2 })]);
    expect(r.lines[0].short).toBe(3);
  });
  it("FIFO uses lot order and prefers pick faces, emptying small quantities first on ties", () => {
    const inv = [rec({ id: "a", lot: "L2", total: 10 }), rec({ id: "b", lot: "L1", total: 10 })];
    expect(allocateOrder(order(4), inv, locs, { ...rules, strategy: "FIFO" }, NOW).reservations[0].inventoryId).toBe("b");
    const tie = [rec({ id: "a", total: 50 }), rec({ id: "b", total: 5 }), rec({ id: "c", total: 5 })];
    const l = [loc("ATL-A-a", "pallet"), loc("ATL-A-b", "pick-bin"), loc("ATL-A-c", "pallet")];
    expect(allocateOrder(order(3), tie, l, rules, NOW).reservations[0].inventoryId).toBe("b");
  });
  it("splits shortage into a backorder when partial is allowed and reserves nothing when it is not", () => {
    const inv = [rec({ id: "a", total: 4 })];
    const p = allocateOrder(order(10), inv, locs, rules, NOW);
    expect(p.lines[0]).toMatchObject({ allocated: 4, short: 6 });
    expect(p.complete).toBe(false);
    const strict = allocateOrder(order(10), inv, locs, { ...rules, allowPartial: false }, NOW);
    expect(strict.blocked).toBe(true);
    expect(strict.reservations).toEqual([]);
  });
  it("reports nothing when there is no sellable stock", () => {
    expect(allocateOrder(order(1), [rec({ id: "a", hold: "damaged" })], locs, rules, NOW).nothing).toBe(true);
  });
  it("merges duplicate lines of one SKU so stock is not double-counted", () => {
    const o = order(6);
    o.lines.push({ ...o.lines[0], quantity: 6 });
    const r = allocateOrder(o, [rec({ id: "a", total: 10 })], locs, rules, NOW);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ requested: 12, allocated: 10, short: 2 });
  });
});

describe("reservations", () => {
  const inv = [rec({ id: "a", total: 10, available: 10 })];
  const resv = [{ inventoryId: "a", productId: "p1", sku: "SKU1", locationCode: "x", lot: "L", quantity: 4 }];
  it("apply and release are inverses", () => {
    const reserved = applyReservations(inv, resv, 1);
    expect(reserved[0]).toMatchObject({ reserved: 4, available: 6, total: 10 });
    expect(applyReservations(reserved, resv, -1)[0]).toMatchObject({ reserved: 0, available: 10, total: 10 });
  });
  it("consuming removes on-hand and the reservation together", () => {
    const out = consumeReservations(applyReservations(inv, resv, 1), resv);
    expect(out[0]).toMatchObject({ total: 6, reserved: 0, available: 6 });
  });
  it("never goes negative", () => {
    expect(applyReservations(inv, resv, -1)[0].reserved).toBe(0);
  });
});

describe("expiry helpers", () => {
  it("classifies dates", () => {
    expect(daysToExpiry({ expiresAt: undefined }, NOW)).toBeNull();
    expect(isExpired({ expiresAt: day(-1) }, NOW)).toBe(true);
    expect(isExpiring({ expiresAt: day(10) }, NOW, 30)).toBe(true);
    expect(isExpiring({ expiresAt: day(40) }, NOW, 30)).toBe(false);
    expect(isSellable(rec({ id: "a", expiresAt: day(5) }), NOW, 7)).toBe(false);
    expect(isSellable(rec({ id: "a", hold: "available" }), NOW)).toBe(true);
  });
});

describe("rules validation", () => {
  it("accepts defaults", () => expect(validateRules(DEFAULT_RULES)).toEqual([]));
  it("rejects inconsistent values", () => {
    const bad = { ...DEFAULT_RULES, replenishment: { ...DEFAULT_RULES.replenishment, triggerPct: 60, targetPct: 40, fromTypes: [] }, wave: { ...DEFAULT_RULES.wave, maxOrders: 0 } };
    const errs = validateRules(bad);
    expect(errs.length).toBeGreaterThanOrEqual(3);
  });
});
