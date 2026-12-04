import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { buildLpns, canMoveLpn, looseUnits, lpnsForReceipt, mergeLpns, palletQty, reconcileLpns, splitEvenly, splitLpn } from "@/lib/domain/lpn";
import type { Location, Lpn } from "@/types";

const seed = getSeed();
const mk = (o: Partial<Lpn> = {}): Lpn => ({ id: "LPN-1", warehouseId: "WH-ATL", type: "pallet", locationCode: "ATL-B-1", productId: "p", sku: "S", productName: "P", lot: "L1", quantity: 10, createdAt: "2026-01-01", ...o });

describe("splitEvenly", () => {
  it("always sums to the total and caps the pallet count", () => {
    for (const [t, s] of [[100, 24], [5, 24], [1000, 24], [97, 10]] as const) {
      const parts = splitEvenly(t, s);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(t);
      expect(parts.length).toBeLessThanOrEqual(6);
      expect(parts.every((p) => p > 0)).toBe(true);
    }
    expect(splitEvenly(0, 24)).toEqual([]);
  });
});

describe("seeded LPNs", () => {
  it("cover pallet/bulk/cold stock exactly and never exceed it", () => {
    const typeOf = new Map(seed.locations.map((l) => [`${l.warehouseId}:${l.code}`, l.type]));
    const sum = new Map<string, number>();
    seed.lpns.forEach((l) => sum.set(`${l.warehouseId}|${l.locationCode}|${l.productId}`, (sum.get(`${l.warehouseId}|${l.locationCode}|${l.productId}`) ?? 0) + l.quantity));
    expect(seed.lpns.length).toBeGreaterThan(50);
    for (const r of seed.inventory) {
      const t = typeOf.get(`${r.warehouseId}:${r.locationCode}`);
      const covered = sum.get(`${r.warehouseId}|${r.locationCode}|${r.productId}`) ?? 0;
      if (t === "pallet" || t === "bulk" || t === "cold") expect(covered).toBe(r.total);
      else expect(covered).toBe(0);
    }
    expect(new Set(seed.lpns.map((l) => l.id)).size).toBe(seed.lpns.length);
  });
  it("is deterministic", () => expect(buildLpns(seed.inventory, seed.locations, seed.products)).toEqual(seed.lpns));
});

describe("lpn operations", () => {
  it("splits and validates quantities", () => {
    const r = splitLpn(mk(), 4, "LPN-2");
    expect(r.ok && [r.kept.quantity, r.created.quantity, r.created.id]).toEqual([6, 4, "LPN-2"]);
    for (const q of [0, -1, 10, 11, 1.5]) expect(splitLpn(mk(), q, "x").ok).toBe(false);
  });
  it("merges only identical stock and conserves units", () => {
    const m = mergeLpns([mk(), mk({ id: "LPN-2", quantity: 5 })]);
    expect(m.ok && m.merged.quantity).toBe(15);
    expect(mergeLpns([mk(), mk({ id: "LPN-2", lot: "L2" })]).ok).toBe(false);
    expect(mergeLpns([mk()]).ok).toBe(false);
  });
  it("builds receipt LPNs that sum to the received quantity", () => {
    const base = { warehouseId: "WH-ATL" as const, locationCode: "X", productId: "p", sku: "S", productName: "P", lot: "L", createdAt: "" };
    const out = lpnsForReceipt(base, 130, undefined, 5);
    expect(out.reduce((s, l) => s + l.quantity, 0)).toBe(130);
    expect(out.every((l) => l.quantity <= palletQty(undefined))).toBe(true);
    expect(new Set(out.map((l) => l.id)).size).toBe(out.length);
  });
  it("refuses moves to unusable, full, foreign or lot-mixing locations", () => {
    const l = mk();
    const dest = { id: "d", code: "ATL-B-2", warehouseId: "WH-ATL", zone: "B", aisle: "", rack: "", shelf: "", bin: "", type: "pallet", capacity: 100, occupied: 0, status: "active", productIds: [], lastCountedAt: "" } as Location;
    expect(canMoveLpn(l, dest, [])).toBeNull();
    expect(canMoveLpn(l, { ...dest, status: "blocked" }, [])).toMatch(/blocked/);
    expect(canMoveLpn(l, { ...dest, occupied: 95 }, [])).toMatch(/room/);
    expect(canMoveLpn(l, { ...dest, type: "dock" }, [])).toMatch(/dock/);
    expect(canMoveLpn(l, { ...dest, warehouseId: "WH-DAL" }, [])).toMatch(/another site/);
    expect(canMoveLpn(l, { ...dest, code: l.locationCode }, [])).toMatch(/already/);
    const mixed = [{ warehouseId: "WH-ATL", locationCode: "ATL-B-2", productId: "p", lot: "OTHER", total: 5 }] as never;
    expect(canMoveLpn(l, dest, mixed)).toMatch(/cannot be mixed/);
  });
  it("trims newest LPNs when stock drops and leaves them alone otherwise", () => {
    const a = mk({ id: "LPN-1", quantity: 10, createdAt: "2026-01-01" });
    const b = mk({ id: "LPN-2", quantity: 10, createdAt: "2026-02-01" });
    const inv = (total: number) => [{ warehouseId: "WH-ATL", locationCode: "ATL-B-1", productId: "p", total }] as never;
    expect(reconcileLpns([a, b], inv(20))).toEqual([a, b]);
    const trimmed = reconcileLpns([a, b], inv(14));
    expect(trimmed.map((l) => [l.id, l.quantity])).toEqual([["LPN-1", 10], ["LPN-2", 4]]);
    expect(reconcileLpns([a, b], inv(10)).map((l) => l.id)).toEqual(["LPN-1"]);
    expect(reconcileLpns([a, b], inv(0))).toEqual([]);
  });
  it("counts loose units", () => {
    expect(looseUnits([mk()], { warehouseId: "WH-ATL", locationCode: "ATL-B-1", productId: "p", total: 25 })).toBe(15);
  });
});
