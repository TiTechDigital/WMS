import { CURRENT_USER } from "@/lib/session";
import { describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore, total } from "./store-helpers";
import { buildCountLines } from "@/lib/domain/cycle-count";
import type { CycleCount } from "@/types";

const wh = "WH-ATL";

describe("inbound", () => {
  it("posts received stock to inventory only when the ASN completes", () => {
    const { result } = renderStore();
    const asn = result.current.inbound.find((s) => s.status === "putaway")!;
    const line = asn.lines.find((l) => l.received - l.damaged > 0 || l.expected > 0)!;
    const before = total(result.current.all.inventory, wh, line.productId);
    act(() => void result.current.actions.advanceInbound(asn.id));
    const after = result.current.inbound.find((s) => s.id === asn.id)!;
    expect(after.status).toBe("completed");
    const expectedAdd = asn.lines.filter((l) => l.productId === line.productId).reduce((s, l) => s + Math.max(0, l.received - l.damaged), 0);
    expect(total(result.current.all.inventory, wh, line.productId)).toBe(before + expectedAdd);
    expect(result.current.activity[0].module).toBe("Inbound");
  });
  it("does not advance past completed", () => {
    const { result } = renderStore();
    const done = result.current.inbound.find((s) => s.status === "completed")!;
    act(() => void result.current.actions.advanceInbound(done.id));
    expect(result.current.inbound.find((s) => s.id === done.id)!.status).toBe("completed");
  });
});

describe("transfers", () => {
  it("moves stock from source to destination on completion and conserves totals", () => {
    const { result } = renderStore();
    const t = result.current.transfers.find((x) => x.status === "in_transit" && x.type !== "inter-warehouse");
    expect(t, "seed should contain an in-transit internal transfer").toBeDefined();
    if (!t) return;
    const l = t.lines[0];
    const before = total(result.current.all.inventory, wh, l.productId);
    act(() => result.current.actions.setTransferStatus(t.id, "completed"));
    expect(total(result.current.all.inventory, wh, l.productId)).toBe(before);
    expect(result.current.transfers.find((x) => x.id === t.id)!.status).toBe("completed");
  });
  it("cancelling leaves stock untouched", () => {
    const { result } = renderStore();
    const t = result.current.transfers.find((x) => x.status === "requested" || x.status === "in_transit")!;
    const snap = JSON.stringify(result.current.inventory.map((r) => [r.id, r.total]));
    act(() => result.current.actions.setTransferStatus(t.id, "cancelled"));
    expect(JSON.stringify(result.current.inventory.map((r) => [r.id, r.total]))).toBe(snap);
  });
});

describe("adjustments", () => {
  it("approval applies the delta; rejection does not; decisions are final", () => {
    const { result } = renderStore();
    const [a, b] = result.current.adjustments.filter((x) => x.status === "pending");
    const ta = total(result.current.all.inventory, wh, a.productId);
    act(() => result.current.actions.reviewAdjustment(a.id, "approved"));
    expect(total(result.current.all.inventory, wh, a.productId)).toBe(Math.max(0, ta + (a.after - a.before)));
    const tb = total(result.current.all.inventory, wh, b.productId);
    act(() => result.current.actions.reviewAdjustment(b.id, "rejected"));
    expect(total(result.current.all.inventory, wh, b.productId)).toBe(tb);
    const again = total(result.current.all.inventory, wh, a.productId);
    act(() => result.current.actions.reviewAdjustment(a.id, "approved"));
    expect(total(result.current.all.inventory, wh, a.productId)).toBe(again);
  });
});

describe("picking", () => {
  it("completing every line completes the task and releases the order to packing", () => {
    const { result } = renderStore();
    const task = result.current.pickTasks.find((t) => t.status !== "completed" && t.lines.length > 0)!;
    task.lines.forEach((l, i) => act(() => void result.current.actions.confirmPick(task.id, i, l.quantity)));
    expect(result.current.pickTasks.find((t) => t.id === task.id)!.status).toBe("completed");
    expect(result.current.orders.find((o) => o.id === task.orderId)!.status).toBe("packing");
  });
  it("a short pick keeps the task open", () => {
    const { result } = renderStore();
    const task = result.current.pickTasks.find((t) => t.status === "queued" && t.lines[0].quantity > 1)!;
    act(() => void result.current.actions.confirmPick(task.id, 0, task.lines[0].quantity - 1));
    expect(result.current.pickTasks.find((t) => t.id === task.id)!.status).toBe("in_progress");
  });
});

describe("cycle counts", () => {
  const setup = () => {
    const { result } = renderStore();
    const lines = buildCountLines(result.current.all.inventory.filter((r) => r.warehouseId === wh), result.current.products, { zone: "A", limit: 3 });
    const c: CycleCount = { id: "CC-T1", warehouseId: wh, name: "Test", scope: "A", status: "scheduled", scheduledFor: "", createdBy: "t", createdAt: "", lines };
    act(() => result.current.actions.createCycleCount(c));
    act(() => result.current.actions.startCycleCount(c.id));
    return { result, c, lines };
  };
  const count = (r: ReturnType<typeof renderStore>["result"], id: string, lines: { inventoryId: string; expected: number }[], delta: number[]) =>
    lines.forEach((l, i) => act(() => r.current.actions.recordCount(id, l.inventoryId, l.expected + delta[i])));

  it("cannot be submitted until every line is counted", () => {
    const { result, c, lines } = setup();
    act(() => result.current.actions.recordCount(c.id, lines[0].inventoryId, lines[0].expected));
    let out: unknown;
    act(() => void (out = result.current.actions.submitCycleCount(c.id)));
    expect(out).toBeUndefined();
    expect(result.current.cycleCounts.find((x) => x.id === c.id)!.status).toBe("in_progress");
  });
  it("a clean count completes without touching stock", () => {
    const { result, c, lines } = setup();
    const snap = JSON.stringify(result.current.all.inventory.map((r) => r.total));
    count(result, c.id, lines, [0, 0, 0]);
    act(() => void result.current.actions.submitCycleCount(c.id));
    expect(result.current.cycleCounts.find((x) => x.id === c.id)!.status).toBe("completed");
    expect(JSON.stringify(result.current.all.inventory.map((r) => r.total))).toBe(snap);
  });
  it("variances hold stock until approval, then post adjustments and correct inventory", () => {
    const { result, c, lines } = setup();
    const before = lines.map((l) => result.current.all.inventory.find((r) => r.id === l.inventoryId)!.total);
    const adjBefore = result.current.adjustments.length;
    count(result, c.id, lines, [-1, 0, 2]);
    act(() => void result.current.actions.submitCycleCount(c.id));
    expect(result.current.cycleCounts.find((x) => x.id === c.id)!.status).toBe("review");
    expect(result.current.all.inventory.find((r) => r.id === lines[0].inventoryId)!.total).toBe(before[0]);
    // The counter cannot sign off their own count: it stays in review until a second person approves.
    act(() => void result.current.actions.approveCycleCount(c.id));
    expect(result.current.cycleCounts.find((x) => x.id === c.id)!.status).toBe("review");
    const me = CURRENT_USER.name;
    CURRENT_USER.name = "Second Approver";
    try { act(() => void result.current.actions.approveCycleCount(c.id)); } finally { CURRENT_USER.name = me; }
    expect(result.current.cycleCounts.find((x) => x.id === c.id)!.status).toBe("completed");
    expect(result.current.adjustments.length).toBe(adjBefore + 2);
    expect(result.current.all.inventory.find((r) => r.id === lines[0].inventoryId)!.total).toBe(Math.max(0, before[0] - 1));
    expect(result.current.all.inventory.find((r) => r.id === lines[2].inventoryId)!.total).toBe(before[2] + 2);
    expect(result.current.all.inventory.find((r) => r.id === lines[1].inventoryId)!.total).toBe(before[1]);
  });
  it("recount clears only variance lines and cancel never changes stock", () => {
    const { result, c, lines } = setup();
    count(result, c.id, lines, [-1, 0, 0]);
    act(() => void result.current.actions.submitCycleCount(c.id));
    act(() => result.current.actions.requestRecount(c.id));
    const cc = result.current.cycleCounts.find((x) => x.id === c.id)!;
    expect(cc.status).toBe("in_progress");
    expect(cc.lines[0].counted).toBeUndefined();
    expect(cc.lines[1].counted).toBe(lines[1].expected);
    const snap = JSON.stringify(result.current.all.inventory.map((r) => r.total));
    act(() => result.current.actions.cancelCycleCount(c.id));
    expect(result.current.cycleCounts.find((x) => x.id === c.id)!.status).toBe("cancelled");
    expect(JSON.stringify(result.current.all.inventory.map((r) => r.total))).toBe(snap);
  });
});

describe("returns", () => {
  it("requires authorisation before receipt and only restocks restock lines", () => {
    const { result } = renderStore();
    const req = result.current.returns.find((r) => r.status === "requested")!;
    const l = req.lines[0];
    let out: unknown;
    act(() => void (out = result.current.actions.receiveReturn(req.id, [{ productId: l.productId, receivedQty: l.quantity, disposition: "restock" }])));
    expect(out).toBeUndefined();
    act(() => result.current.actions.reviewReturn(req.id, "authorized"));
    const before = total(result.current.all.inventory, wh, l.productId);
    act(() => void result.current.actions.receiveReturn(req.id, [{ productId: l.productId, receivedQty: l.quantity, disposition: "scrap" }]));
    expect(total(result.current.all.inventory, wh, l.productId)).toBe(before);
    expect(result.current.returns.find((r) => r.id === req.id)!.status).toBe("closed");
  });
  it("restocking adds the received quantity back to inventory", () => {
    const { result } = renderStore();
    const auth = result.current.returns.find((r) => r.status === "authorized")!;
    const l = auth.lines[0];
    const before = total(result.current.all.inventory, wh, l.productId);
    let res: { refund: number; restocked: number } | undefined;
    act(() => void (res = result.current.actions.receiveReturn(auth.id, [{ productId: l.productId, receivedQty: l.quantity, disposition: "restock" }])));
    expect(res!.restocked).toBe(l.quantity);
    expect(res!.refund).toBeCloseTo(l.quantity * l.unitPrice, 2);
    expect(total(result.current.all.inventory, wh, l.productId)).toBe(before + l.quantity);
  });
  it("rejecting a return has no stock effect and cannot be received", () => {
    const { result } = renderStore();
    const req = result.current.returns.find((r) => r.status === "requested")!;
    act(() => result.current.actions.reviewReturn(req.id, "rejected"));
    expect(result.current.returns.find((r) => r.id === req.id)!.status).toBe("rejected");
    let out: unknown = "x";
    act(() => void (out = result.current.actions.receiveReturn(req.id, [{ productId: req.lines[0].productId, receivedQty: 1, disposition: "restock" }])));
    expect(out).toBeUndefined();
  });
});

describe("site scoping", () => {
  it("scoped lists only contain the active warehouse and switch with it", () => {
    const { result } = renderStore();
    expect(result.current.orders.every((o) => o.warehouseId === "WH-ATL")).toBe(true);
    act(() => result.current.setWarehouseId("WH-DAL"));
    expect(result.current.orders.every((o) => o.warehouseId === "WH-DAL")).toBe(true);
    expect(result.current.cycleCounts.every((c) => c.warehouseId === "WH-DAL")).toBe(true);
    expect(result.current.returns.every((r) => r.warehouseId === "WH-DAL")).toBe(true);
  });
});

describe("separation of duties", () => {
  it("nobody can approve their own adjustment, but can withdraw it; others still can approve", () => {
    const { result } = renderStore();
    const base = result.current.adjustments.find((x) => x.status === "pending")!;
    const mine = { ...base, id: "ADJ-SELF-1", requestedBy: CURRENT_USER.name, status: "pending" as const };
    act(() => result.current.actions.createAdjustment(mine));
    const t0 = total(result.current.all.inventory, wh, mine.productId);
    act(() => { expect(result.current.actions.reviewAdjustment(mine.id, "approved")).toMatch(/second person/); });
    expect(result.current.adjustments.find((x) => x.id === mine.id)!.status).toBe("pending");
    expect(total(result.current.all.inventory, wh, mine.productId)).toBe(t0);
    act(() => { expect(result.current.actions.reviewAdjustment(mine.id, "rejected")).toBeNull(); });
    expect(result.current.adjustments.find((x) => x.id === mine.id)!.status).toBe("rejected");
    act(() => { expect(result.current.actions.reviewAdjustment(base.id, "approved")).toBeNull(); });
  });
});
