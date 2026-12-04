import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { REFERENCE_NOW } from "@/lib/constants";
import { buildCountLines, countSummary, isCountComplete, lineVariance, staleLocations } from "@/lib/domain/cycle-count";
import { isReceiptComplete, isReturnable, refundValue, returnableQty, stockMovements } from "@/lib/domain/returns";
import { suggestPutaway } from "@/lib/domain/putaway";
import { can, requiredRole, ROLES } from "@/lib/domain/permissions";
import type { CycleCount, ReturnLine } from "@/types";

const seed = getSeed();
const atl = seed.inventory.filter((r) => r.warehouseId === "WH-ATL");

describe("seed data", () => {
  it("is deterministic", () => {
    expect(JSON.stringify(getSeed().cycleCounts)).toBe(JSON.stringify(seed.cycleCounts));
    expect(seed.cycleCounts.length).toBeGreaterThan(0);
    expect(seed.returns.length).toBeGreaterThan(0);
  });
  it("has unique ids", () => {
    for (const list of [seed.cycleCounts, seed.returns, seed.orders, seed.adjustments]) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
  });
});

describe("cycle count", () => {
  const lines = buildCountLines(atl, seed.products, { zone: "A", limit: 5 });
  const count = (counted: (number | undefined)[]): CycleCount => ({
    id: "CC-1", warehouseId: "WH-ATL", name: "t", scope: "A", status: "in_progress", scheduledFor: "", createdBy: "", createdAt: "",
    lines: lines.map((l, i) => ({ ...l, counted: counted[i] })),
  });

  it("snapshots only stocked records in the requested zone, capped by limit", () => {
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(5);
    expect(lines.every((l) => l.locationCode.split("-")[1] === "A" && l.expected > 0)).toBe(true);
  });
  it("is incomplete until every line is counted", () => {
    expect(isCountComplete(count(lines.map(() => undefined)))).toBe(false);
    expect(isCountComplete(count(lines.map((l, i) => (i === 0 ? undefined : l.expected))))).toBe(false);
    expect(isCountComplete(count(lines.map((l) => l.expected)))).toBe(true);
  });
  it("computes variance, value and accuracy", () => {
    const c = count(lines.map((l, i) => (i === 0 ? l.expected - 2 : l.expected)));
    const s = countSummary(c);
    expect(lineVariance(c.lines[0])).toBe(-2);
    expect(s.variances).toBe(1);
    expect(s.netUnits).toBe(-2);
    expect(s.netValue).toBeCloseTo(-2 * c.lines[0].unitCost, 2);
    expect(s.accuracy).toBeLessThan(1);
    expect(countSummary(count(lines.map((l) => l.expected))).accuracy).toBe(1);
  });
  it("finds stale locations oldest first", () => {
    const stale = staleLocations(seed.locations.filter((l) => l.warehouseId === "WH-ATL"), REFERENCE_NOW, 1);
    for (let i = 1; i < stale.length; i++) expect(stale[i - 1].lastCountedAt <= stale[i].lastCountedAt).toBe(true);
  });
});

describe("returns", () => {
  const shipped = seed.orders.find((o) => o.status === "shipped" && o.shippedAt)!;
  it("allows returns only for shipped orders inside the window", () => {
    expect(isReturnable(shipped, REFERENCE_NOW)).toBe(true);
    expect(isReturnable(shipped, new Date(REFERENCE_NOW.getTime() + 90 * 86400000))).toBe(false);
    const open = seed.orders.find((o) => o.status === "picking")!;
    expect(isReturnable(open, REFERENCE_NOW)).toBe(false);
  });
  it("does not let the same units be returned twice", () => {
    const first = returnableQty(shipped, []);
    expect(first.length).toBe(shipped.lines.length);
    const l = first[0];
    const claim = { orderId: shipped.id, status: "authorized", lines: [{ productId: l.line.productId, quantity: l.available }] } as never;
    expect(returnableQty(shipped, [claim]).find((x) => x.line.productId === l.line.productId)).toBeUndefined();
    const rejected = { orderId: shipped.id, status: "rejected", lines: [{ productId: l.line.productId, quantity: l.available }] } as never;
    expect(returnableQty(shipped, [rejected]).length).toBe(first.length);
  });
  it("restocks only restock lines and computes refund on received qty", () => {
    const lines: ReturnLine[] = [
      { productId: "a", sku: "A", productName: "A", quantity: 3, unitPrice: 10, receivedQty: 3, disposition: "restock" },
      { productId: "b", sku: "B", productName: "B", quantity: 2, unitPrice: 5, receivedQty: 2, disposition: "scrap" },
      { productId: "c", sku: "C", productName: "C", quantity: 2, unitPrice: 5, receivedQty: 0, disposition: "restock" },
    ];
    expect(stockMovements(lines)).toEqual([{ productId: "a", quantity: 3, disposition: "restock" }]);
    expect(refundValue(lines)).toBe(40);
    expect(refundValue(lines, true)).toBe(30);
    expect(isReceiptComplete(lines)).toBe(true);
    expect(isReceiptComplete([{ ...lines[0], disposition: undefined }])).toBe(false);
    expect(isReceiptComplete([{ ...lines[0], receivedQty: 9 }])).toBe(false);
  });
});

describe("putaway", () => {
  const locs = seed.locations.filter((l) => l.warehouseId === "WH-ATL");
  it("only suggests active, compatible locations with enough room", () => {
    const p = seed.products.find((x) => x.storage === "ambient")!;
    const s = suggestPutaway(p, 5, locs, atl);
    expect(s.length).toBeGreaterThan(0);
    for (const x of s) {
      expect(x.location.status).toBe("active");
      expect(["pick-bin", "pallet", "bulk"]).toContain(x.location.type);
      expect(x.free).toBeGreaterThanOrEqual(5);
    }
  });
  it("routes chilled goods to cold storage and prefers locations already holding the SKU", () => {
    const cold = seed.products.find((x) => x.storage === "chilled");
    if (cold) for (const x of suggestPutaway(cold, 1, locs, atl)) expect(x.location.type).toBe("cold");
    const rec = atl.find((r) => r.total > 0 && locs.find((l) => l.code === r.locationCode)?.status === "active")!;
    const p = seed.products.find((x) => x.id === rec.productId)!;
    const top = suggestPutaway(p, 1, locs, atl, 10).filter((x) => x.reasons[0] === "Already holds this SKU");
    expect(top.length).toBeGreaterThan(0);
  });
  it("returns nothing when no location can hold the quantity", () => {
    expect(suggestPutaway(seed.products[0], 10_000_000, locs, atl)).toEqual([]);
  });
});

describe("permissions", () => {
  it("is monotonic across roles", () => {
    for (const perm of ["adjustment.approve", "settings.edit", "pick.execute"] as const) {
      const allowed = ROLES.map((r) => can(r, perm));
      expect(allowed.indexOf(true)).toBe(ROLES.indexOf(requiredRole(perm)));
      expect(allowed.slice(allowed.indexOf(true)).every(Boolean)).toBe(true);
    }
  });
  it("keeps viewers read-only and admins all-powerful", () => {
    expect(can("Viewer", "pick.execute")).toBe(false);
    expect(can("Operator", "adjustment.approve")).toBe(false);
    expect(can("Manager", "adjustment.approve")).toBe(true);
    expect(can("Manager", "settings.edit")).toBe(false);
    expect(can("Admin", "settings.edit")).toBe(true);
  });
});
