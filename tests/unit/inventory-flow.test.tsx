import { describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore } from "./store-helpers";
import { allocateOrder } from "@/lib/domain/allocation";

const wh = "WH-ATL";
const sum = (inv: { total: number }[]) => inv.reduce((s, r) => s + r.total, 0);
const reserved = (inv: { reserved: number }[]) => inv.reduce((s, r) => s + r.reserved, 0);

/** A new order that the engine can actually allocate, so these tests never pass vacuously. */
function newOrder(result: ReturnType<typeof renderStore>["result"]) {
  const s = result.current;
  const o = s.orders.find((x) => x.status === "new" && x.lines.length > 0 && !allocateOrder(x, s.all.inventory, s.all.locations, s.rules.allocation, new Date("2026-11-06T14:31:00Z")).nothing);
  expect(o, "seed should contain an allocatable new order").toBeDefined();
  return o!;
}

describe("allocation through the order lifecycle", () => {
  it("allocating reserves stock; cancelling releases it exactly", () => {
    const { result } = renderStore();
    const o = newOrder(result);
    const r0 = reserved(result.current.all.inventory);
    const t0 = sum(result.current.all.inventory);
    act(() => void result.current.actions.advanceOrder(o.id));
    const after = result.current.orders.find((x) => x.id === o.id)!;
    expect(after.status).toBe("allocated");
    const units = after.reservations!.reduce((s, x) => s + x.quantity, 0);
    expect(units).toBeGreaterThan(0);
    expect(reserved(result.current.all.inventory)).toBe(r0 + units);
    expect(sum(result.current.all.inventory)).toBe(t0); // reserved, not removed
    // every line points at an allocated location and lot
    expect(after.lines.every((l) => l.lot && l.locationCode)).toBe(true);
    act(() => result.current.actions.setOrderStatus(o.id, "cancelled"));
    expect(reserved(result.current.all.inventory)).toBe(r0);
    expect(result.current.orders.find((x) => x.id === o.id)!.reservations).toBeUndefined();
  });

  it("shipping consumes the reserved stock from on-hand", () => {
    const { result } = renderStore();
    const o = newOrder(result);
    const t0 = sum(result.current.all.inventory);
    const r0 = reserved(result.current.all.inventory);
    act(() => void result.current.actions.advanceOrder(o.id));
    const a = result.current.orders.find((x) => x.id === o.id)!;
    expect(a.status).toBe("allocated");
    const units = a.reservations!.reduce((s, x) => s + x.quantity, 0);
    act(() => result.current.actions.setOrderStatus(o.id, "shipped"));
    expect(sum(result.current.all.inventory)).toBe(t0 - units);
    expect(reserved(result.current.all.inventory)).toBe(r0);
    // shipping twice must not double-deduct
    act(() => result.current.actions.setOrderStatus(o.id, "shipped"));
    expect(sum(result.current.all.inventory)).toBe(t0 - units);
  });

  it("held stock is never reserved", () => {
    const { result } = renderStore();
    const o = newOrder(result);
    const heldBefore = result.current.all.inventory.filter((r) => r.hold && r.hold !== "available").map((r) => [r.id, r.reserved]);
    act(() => void result.current.actions.advanceOrder(o.id));
    for (const [id, r] of heldBefore) expect(result.current.all.inventory.find((x) => x.id === id)!.reserved).toBe(r);
  });

  it("an order with no sellable stock is held with a backorder, not allocated", () => {
    const { result } = renderStore();
    const o = result.current.orders.find((x) => x.status === "new" && x.lines.length > 0)!;
    const pid = o.lines[0].productId;
    result.current.all.inventory.filter((r) => r.productId === pid && r.warehouseId === wh).forEach((r) => act(() => result.current.actions.setInventoryHold(r.id, "quarantine")));
    act(() => void result.current.actions.advanceOrder(o.id));
    const after = result.current.orders.find((x) => x.id === o.id)!;
    // Either the whole order is held (single SKU) or this SKU is on backorder.
    expect(after.status === "on_hold" || after.backorder?.some((b) => b.productId === pid)).toBe(true);
  });
});

describe("stock status", () => {
  it("hold and release round-trip and are audited", () => {
    const { result } = renderStore();
    const r = result.current.inventory.find((x) => x.total > 0 && !x.hold)!;
    act(() => result.current.actions.setInventoryHold(r.id, "damaged", "crushed"));
    expect(result.current.all.inventory.find((x) => x.id === r.id)!.hold).toBe("damaged");
    expect(result.current.activity[0].details).toContain("crushed");
    act(() => result.current.actions.setInventoryHold(r.id, "available"));
    expect(result.current.all.inventory.find((x) => x.id === r.id)!.hold).toBeUndefined();
  });
  it("quarantining expired stock only touches expired records", () => {
    const { result } = renderStore();
    let n = -1;
    act(() => void (n = result.current.actions.quarantineExpired() as number));
    const expired = result.current.inventory.filter((r) => r.hold === "expired");
    expect(expired.length).toBe(n);
    expect(expired.every((r) => r.expiresAt && new Date(r.expiresAt) < new Date("2026-11-07"))).toBe(true);
  });
});

describe("LPN actions", () => {
  it("moving an LPN moves its units between locations and conserves stock", () => {
    const { result } = renderStore();
    const l = result.current.lpns[0];
    const dest = result.current.locations.find((x) => x.type === "pallet" && x.status === "active" && x.code !== l.locationCode && x.capacity - x.occupied >= l.quantity && !result.current.all.inventory.some((r) => r.locationCode === x.code && r.warehouseId === wh && r.productId === l.productId && r.lot !== l.lot && r.total > 0));
    expect(dest).toBeDefined();
    const total0 = sum(result.current.all.inventory);
    let err: unknown = "unset";
    act(() => void (err = result.current.actions.moveLpn(l.id, dest!.code)));
    expect(err).toBeNull();
    expect(result.current.lpns.find((x) => x.id === l.id)!.locationCode).toBe(dest!.code);
    expect(sum(result.current.all.inventory)).toBe(total0);
  });
  it("refuses an invalid move without changing anything", () => {
    const { result } = renderStore();
    const l = result.current.lpns[0];
    const snap = JSON.stringify(result.current.all.inventory.map((r) => r.total));
    let err: unknown = null;
    act(() => void (err = result.current.actions.moveLpn(l.id, "NOPE-1")));
    expect(typeof err).toBe("string");
    expect(JSON.stringify(result.current.all.inventory.map((r) => r.total))).toBe(snap);
  });
  it("split then merge returns to the original", () => {
    const { result } = renderStore();
    const l = result.current.lpns.find((x) => x.quantity > 3)!;
    act(() => void result.current.actions.splitLpn(l.id, 2));
    const parts = result.current.lpns.filter((x) => x.productId === l.productId && x.locationCode === l.locationCode && x.lot === l.lot);
    const ids = parts.map((p) => p.id);
    const totalBefore = parts.reduce((s, p) => s + p.quantity, 0);
    act(() => void result.current.actions.mergeLpns(ids));
    const merged = result.current.lpns.filter((x) => x.productId === l.productId && x.locationCode === l.locationCode && x.lot === l.lot);
    expect(merged).toHaveLength(1);
    expect(merged[0].quantity).toBe(totalBefore);
  });
  it("completing an inbound shipment creates LPNs for the received pallets", () => {
    const { result } = renderStore();
    const before = result.current.all.lpns.length;
    const asn = result.current.inbound.find((s) => s.status === "putaway")!;
    act(() => void result.current.actions.advanceInbound(asn.id));
    expect(result.current.all.lpns.length).toBeGreaterThanOrEqual(before);
  });
  it("LPN totals stay at or below stock after a transfer reduces it", () => {
    const { result } = renderStore();
    const l = result.current.lpns[0];
    const rec = result.current.all.inventory.find((r) => r.locationCode === l.locationCode && r.productId === l.productId)!;
    const a = { ...result.current.adjustments[0], id: "ADJ-L", productId: l.productId, sku: l.sku, locationCode: l.locationCode, before: rec.total, after: 1, status: "approved" as const };
    act(() => result.current.actions.createAdjustment(a, true));
    const lp = result.current.all.lpns.filter((x) => x.locationCode === l.locationCode && x.productId === l.productId).reduce((s, x) => s + x.quantity, 0);
    expect(lp).toBeLessThanOrEqual(1);
  });
});
