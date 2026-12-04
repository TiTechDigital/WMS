import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";

const original = CURRENT_USER.role;
afterEach(() => void (CURRENT_USER.role = original));

describe("stock ledger", () => {
  it("records every on-hand change with its cause, and the entries add up", () => {
    const { result } = renderStore();
    expect(result.current.ledger).toHaveLength(0);
    const kit = result.current.kits[0];
    act(() => void result.current.actions.buildKit(kit.id, 2));
    const entries = result.current.ledger;
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.delta < 0 && e.reason === "Kits assembled" && e.ref === kit.sku)).toBe(true);
    const drawn = entries.reduce((t, e) => t - e.delta, 0);
    expect(drawn).toBe(kit.components.reduce((t, c) => t + c.quantity * 2, 0));
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });
  it("does not record reservation-only or hold-only changes", () => {
    const { result } = renderStore();
    const rec = result.current.inventory.find((r) => r.total > 0 && !r.hold)!;
    act(() => void result.current.actions.setInventoryHold(rec.id, "quarantine"));
    expect(result.current.ledger).toHaveLength(0);
  });
});

describe("order modification", () => {
  const pickOrder = (r: ReturnType<typeof renderStore>["result"], status: string) => r.current.orders.find((o) => o.status === status && o.lines.length >= 1)!;
  it("changes quantities on a new order and rejects bad input", () => {
    const { result } = renderStore();
    const o = pickOrder(result, "new");
    const q = o.lines.map((l) => l.quantity);
    act(() => { expect(result.current.actions.modifyOrderLines(o.id, q.map(() => -1))).toMatch(/whole numbers/); });
    act(() => { expect(result.current.actions.modifyOrderLines(o.id, q.map(() => 0))).toMatch(/at least one line/); });
    act(() => { expect(result.current.actions.modifyOrderLines(o.id, [1])).toBe(q.length === 1 ? null : "Quantities must be whole numbers of zero or more."); });
    act(() => { expect(result.current.actions.modifyOrderLines(o.id, q.map((x) => x + 1))).toBeNull(); });
    expect(result.current.orders.find((x) => x.id === o.id)!.lines.map((l) => l.quantity)).toEqual(q.map((x) => x + 1));
  });
  it("releases reservations when an allocated order is edited, and re-allocation works again", () => {
    const { result } = renderStore();
    const o = pickOrder(result, "new");
    act(() => void result.current.actions.advanceOrder(o.id));
    const after = result.current.orders.find((x) => x.id === o.id)!;
    if (after.status !== "allocated") return; // held for stock: nothing reserved
    const reserved = () => result.current.all.inventory.reduce((t, r) => t + r.reserved, 0);
    const before = reserved();
    act(() => { expect(result.current.actions.modifyOrderLines(o.id, after.lines.map((l) => l.quantity))).toBeNull(); });
    expect(reserved()).toBeLessThan(before);
    const edited = result.current.orders.find((x) => x.id === o.id)!;
    expect(edited.status).toBe("new");
    expect(edited.reservations).toBeUndefined();
    expect(result.current.pickTasks.some((t) => t.orderId === o.id)).toBe(false);
    act(() => void result.current.actions.advanceOrder(o.id));
    expect(["allocated", "on_hold"]).toContain(result.current.orders.find((x) => x.id === o.id)!.status);
  });
  it("refuses once picking has started, and for viewers", () => {
    const { result } = renderStore();
    const picking = result.current.orders.find((o) => o.status === "picking")!;
    act(() => { expect(result.current.actions.modifyOrderLines(picking.id, picking.lines.map((l) => l.quantity))).toMatch(/before picking/); });
    CURRENT_USER.role = "Viewer";
    const n = pickOrder(result, "new");
    act(() => { expect(result.current.actions.modifyOrderLines(n.id, n.lines.map((l) => l.quantity + 1))).toBeUndefined(); });
  });
});
