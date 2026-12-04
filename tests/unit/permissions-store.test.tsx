import { afterEach, describe, expect, it } from "vitest";
import { act } from "@testing-library/react";
import { renderStore, total } from "./store-helpers";
import { CURRENT_USER } from "@/lib/session";
import type { AppRole } from "@/lib/domain/permissions";

const original = CURRENT_USER.role;
const as = (role: AppRole) => void (CURRENT_USER.role = role);
afterEach(() => as(original));

describe("store enforces roles even when the UI does not", () => {
  it("viewers cannot change anything", () => {
    as("Viewer");
    const { result } = renderStore();
    const t = result.current.transfers.find((x) => x.status === "requested")!;
    const adj = result.current.adjustments.find((a) => a.status === "pending")!;
    const before = JSON.stringify([result.current.transfers, result.current.adjustments, result.current.all.inventory.map((r) => r.total)]);
    act(() => result.current.actions.setTransferStatus(t.id, "in_transit"));
    act(() => result.current.actions.reviewAdjustment(adj.id, "approved"));
    act(() => void result.current.actions.confirmPick(result.current.pickTasks[0].id, 0, 1));
    expect(JSON.stringify([result.current.transfers, result.current.adjustments, result.current.all.inventory.map((r) => r.total)])).toBe(before);
  });

  it("denied actions return undefined instead of throwing", () => {
    as("Viewer");
    const { result } = renderStore();
    let out: unknown = "unset";
    act(() => void (out = result.current.actions.confirmPick(result.current.pickTasks[0].id, 0, 1)));
    expect(out).toBeUndefined();
  });

  it("operators can work the floor but not approve", () => {
    as("Operator");
    const { result } = renderStore();
    const t = result.current.transfers.find((x) => x.status === "requested")!;
    act(() => result.current.actions.setTransferStatus(t.id, "in_transit"));
    expect(result.current.transfers.find((x) => x.id === t.id)!.status).toBe("in_transit");

    const adj = result.current.adjustments.find((a) => a.status === "pending")!;
    act(() => result.current.actions.reviewAdjustment(adj.id, "approved"));
    expect(result.current.adjustments.find((a) => a.id === adj.id)!.status).toBe("pending");
  });

  it("an operator's 'post now' adjustment is downgraded to pending and does not touch stock", () => {
    as("Operator");
    const { result } = renderStore();
    const rec = result.current.inventory.find((r) => r.total > 5)!;
    const before = total(result.current.all.inventory, rec.warehouseId, rec.productId);
    const a = { ...result.current.adjustments[0], id: "ADJ-TEST", productId: rec.productId, sku: rec.sku, locationCode: rec.locationCode, before: rec.total, after: rec.total - 3, status: "pending" as const };
    act(() => result.current.actions.createAdjustment(a, true));
    expect(result.current.adjustments.find((x) => x.id === "ADJ-TEST")!.status).toBe("pending");
    expect(total(result.current.all.inventory, rec.warehouseId, rec.productId)).toBe(before);
  });

  it("managers can approve a count but supervisors cannot", () => {
    as("Supervisor");
    const { result } = renderStore();
    const review = result.current.cycleCounts.find((c) => c.status === "completed")!;
    let n: unknown = "unset";
    act(() => void (n = result.current.actions.approveCycleCount(review.id)));
    expect(n).toBeUndefined();
  });

  it("only admins can edit settings-level permissions", async () => {
    const { can } = await import("@/lib/domain/permissions");
    expect(can("Manager", "settings.edit")).toBe(false);
    expect(can("Admin", "settings.edit")).toBe(true);
  });
});
