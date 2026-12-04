import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";
import { allocateOrder } from "@/lib/domain/allocation";

const original = CURRENT_USER.role;
afterEach(() => void (CURRENT_USER.role = original));

describe("recall", () => {
  it("quarantines every on-hand record of the lot at this site, and allocation then skips it", () => {
    const { result } = renderStore();
    const rec = result.current.inventory.find((r) => r.total > 0 && !r.hold)!;
    const same = result.current.inventory.filter((r) => r.lot === rec.lot && r.total > 0 && !r.hold);
    let n = 0;
    act(() => { n = result.current.actions.recallLot(rec.lot, "supplier notice") as number; });
    expect(n).toBe(same.length);
    for (const r of same) expect(result.current.inventory.find((x) => x.id === r.id)!.hold).toBe("quarantine");
    act(() => { expect(result.current.actions.recallLot(rec.lot, "again")).toBe(0); }); // nothing left to hold
    expect(result.current.activity[0].action).toBe("Lot recalled");
    const order = result.current.orders.find((o) => o.status === "new" && o.lines.some((l) => l.productId === rec.productId));
    if (order) {
      const alloc = allocateOrder(order, result.current.inventory, result.current.locations, result.current.rules.allocation, new Date());
      expect(alloc.reservations.every((r) => r.inventoryId !== rec.id)).toBe(true);
    }
  });
  it("needs Supervisor", () => {
    CURRENT_USER.role = "Operator";
    const { result } = renderStore();
    const rec = result.current.inventory.find((r) => r.total > 0 && !r.hold)!;
    act(() => { expect(result.current.actions.recallLot(rec.lot, "x")).toBeUndefined(); });
    expect(result.current.inventory.find((x) => x.id === rec.id)!.hold).toBeUndefined();
  });
});

describe("serial numbers", () => {
  const sum = (r: ReturnType<typeof renderStore>["result"], pid: string) => r.current.inventory.filter((x) => x.productId === pid).reduce((t, x) => t + x.total, 0);
  // A product with a modest on-hand quantity, so "one more than capacity" stays under the batch limit.
  const stocked = (r: ReturnType<typeof renderStore>["result"]) => r.current.inventory.find((x) => x.total >= 5 && !x.hold && sum(r, x.productId) <= 400)!;
  it("registers serials up to the units on hand, rejects duplicates, and tracks the lifecycle", () => {
    const { result } = renderStore();
    const rec = stocked(result);
    const onHand = result.current.inventory.filter((x) => x.productId === rec.productId).reduce((t, x) => t + x.total, 0);
    act(() => { expect(result.current.actions.registerSerials(rec.productId, rec.locationCode, rec.lot, "SN-0001 SN-0002")).toEqual([]); });
    expect(result.current.serials).toHaveLength(2);
    act(() => { expect(result.current.actions.registerSerials(rec.productId, rec.locationCode, rec.lot, "sn-0002")).toEqual(["SN-0002: already registered."]); });
    const tooMany = Array.from({ length: onHand }, (_, i) => `BIG-${String(i).padStart(4, "0")}`).join(" ");
    act(() => { expect(result.current.actions.registerSerials(rec.productId, rec.locationCode, rec.lot, tooMany)[0]).toMatch(/Only \d+ more/); });
    expect(result.current.serials).toHaveLength(2);
    act(() => { expect(result.current.actions.setSerialStatus("SN-0001", "returned")).toMatch(/cannot become/); });
    act(() => { expect(result.current.actions.setSerialStatus("SN-0001", "shipped", "SO-NOPE")).toMatch(/Enter the order/); });
    act(() => { expect(result.current.actions.setSerialStatus("SN-0001", "scrapped")).toBeNull(); });
    expect(result.current.serials.find((s) => s.serial === "SN-0001")!.history.map((h) => h.status)).toEqual(["in_stock", "scrapped"]);
    act(() => { expect(result.current.actions.setSerialStatus("SN-0001", "in_stock")).toMatch(/cannot become/); });
  });
  it("ships only on an order that is ready and contains that product", () => {
    const { result } = renderStore();
    const o = result.current.orders.find((x) => x.status === "packing")!;
    const line = o.lines[0];
    const rec = result.current.inventory.find((x) => x.productId === line.productId && x.total > 0)!;
    act(() => void result.current.actions.registerSerials(rec.productId, rec.locationCode, rec.lot, "SHIP-001"));
    const newOrder = result.current.orders.find((x) => x.status === "new")!;
    act(() => { expect(result.current.actions.setSerialStatus("SHIP-001", "shipped", newOrder.id)).toMatch(/not ready/); });
    act(() => { expect(result.current.actions.setSerialStatus("SHIP-001", "shipped", o.id)).toBeNull(); });
    expect(result.current.serials.find((s) => s.serial === "SHIP-001")).toMatchObject({ status: "shipped", orderId: o.id });
    act(() => { expect(result.current.actions.setSerialStatus("SHIP-001", "returned")).toBeNull(); });
    expect(result.current.serials.find((s) => s.serial === "SHIP-001")!.orderId).toBeUndefined();
  });
  it("refuses stock that is not at the location, and viewers", () => {
    const { result } = renderStore();
    const rec = stocked(result);
    act(() => { expect(result.current.actions.registerSerials(rec.productId, "NOWHERE", "", "AAA-111")[0]).toMatch(/no stock/); });
    CURRENT_USER.role = "Viewer";
    act(() => { expect(result.current.actions.registerSerials(rec.productId, rec.locationCode, "", "AAA-111")).toBeUndefined(); });
    expect(result.current.serials).toHaveLength(0);
  });
});
