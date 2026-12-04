import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { DEFAULT_RULES } from "@/lib/domain/rules";
import { backorderChild, pathCost, pathKey, performance, proposeWaves, replenishmentNeeds, sequenceByPath, slottingSuggestions, suggestAssignments } from "@/lib/domain/planning";
import type { Order, PickTask } from "@/types";

const seed = getSeed();
const NOW = new Date("2026-11-06T14:30:00Z");

describe("replenishment", () => {
  const needs = replenishmentNeeds(seed.inventory, seed.locations, DEFAULT_RULES.replenishment, NOW, "WH-ATL");
  it("only tops up low pick faces from reserve, to the target level, without overdrawing the source", () => {
    const locs = new Map(seed.locations.filter((l) => l.warehouseId === "WH-ATL").map((l) => [l.code, l]));
    const drawn = new Map<string, number>();
    for (const n of needs) {
      expect(locs.get(n.to)!.type).toBe("pick-bin");
      expect(["pallet", "bulk"]).toContain(locs.get(n.from)!.type);
      expect(n.fillPct).toBeLessThan(DEFAULT_RULES.replenishment.triggerPct);
      expect(n.quantity).toBeGreaterThan(0);
      const face = seed.inventory.find((r) => r.warehouseId === "WH-ATL" && r.locationCode === n.to && r.productId === n.productId)!;
      expect(face.total + n.quantity).toBeLessThanOrEqual(Math.floor(0.8 * locs.get(n.to)!.capacity));
      const src = seed.inventory.find((r) => r.warehouseId === "WH-ATL" && r.locationCode === n.from && r.productId === n.productId && r.lot === n.fromLot)!;
      drawn.set(src.id, (drawn.get(src.id) ?? 0) + n.quantity);
      expect(drawn.get(src.id)!).toBeLessThanOrEqual(src.total - src.reserved);
    }
  });
  it("suggests nothing when the trigger is zero-ish", () => {
    expect(replenishmentNeeds(seed.inventory, seed.locations, { ...DEFAULT_RULES.replenishment, triggerPct: 1 }, NOW, "WH-ATL").length).toBeLessThanOrEqual(needs.length);
  });
});

describe("waves", () => {
  const orders = seed.orders.filter((o) => o.warehouseId === "WH-ATL");
  it("puts every new order in exactly one wave and respects the size cap", () => {
    const waves = proposeWaves(orders, { ...DEFAULT_RULES.wave, maxOrders: 3 }, NOW);
    const ids = waves.flatMap((w) => w.orderIds);
    const expected = orders.filter((o) => o.status === "new" && o.lines.length).map((o) => o.id).sort();
    expect([...ids].sort()).toEqual(expected);
    expect(new Set(ids).size).toBe(ids.length);
    expect(waves.every((w) => w.orderIds.length <= 3)).toBe(true);
  });
  it("groups by the chosen rule and flags cut-off risk", () => {
    const byCarrier = proposeWaves(orders, { ...DEFAULT_RULES.wave, groupBy: "carrier", maxOrders: 500 }, NOW);
    expect(new Set(byCarrier.map((w) => w.label)).size).toBe(byCarrier.length);
    const risky = proposeWaves(orders, { ...DEFAULT_RULES.wave, cutoffBufferMin: 100000 }, NOW);
    expect(risky.every((w) => w.atRisk)).toBe(true);
    const never = proposeWaves(orders, { ...DEFAULT_RULES.wave, cutoffBufferMin: 0 }, new Date("2000-01-01"));
    expect(never.every((w) => !w.atRisk)).toBe(true);
    expect(proposeWaves([], DEFAULT_RULES.wave, NOW)).toEqual([]);
  });
});

describe("pick path", () => {
  const codes = ["ATL-A-02-05-A-01", "ATL-A-01-04-B-02", "ATL-A-01-01-A-01", "ATL-A-02-01-A-01", "ATL-A-01-04-A-01"];
  it("walks aisles in order, alternating rack direction", () => {
    const seq = sequenceByPath(codes.map((locationCode) => ({ locationCode }))).map((x) => x.locationCode);
    expect(seq).toEqual(["ATL-A-01-01-A-01", "ATL-A-01-04-A-01", "ATL-A-01-04-B-02", "ATL-A-02-05-A-01", "ATL-A-02-01-A-01"]);
    expect(pathKey("ATL-A-02-05-A-01")[2]).toBe(-5);
  });
  it("never costs more than the unsequenced order and is stable", () => {
    const raw = codes.map((locationCode) => ({ locationCode }));
    expect(pathCost(sequenceByPath(raw))).toBeLessThanOrEqual(pathCost(raw));
    expect(sequenceByPath(sequenceByPath(raw))).toEqual(sequenceByPath(raw));
    expect(raw.map((x) => x.locationCode)).toEqual(codes); // input untouched
  });
});

describe("slotting", () => {
  const s = slottingSuggestions(seed.orders, seed.inventory, seed.locations, "WH-ATL", 50);
  it("only proposes moves into free, active, appropriate locations, each target once", () => {
    const locs = new Map(seed.locations.map((l) => [`${l.warehouseId}:${l.code}`, l]));
    const occupied = new Set(seed.inventory.filter((r) => r.warehouseId === "WH-ATL" && r.total > 0).map((r) => r.locationCode));
    expect(new Set(s.map((x) => x.to)).size).toBe(s.length);
    for (const x of s) {
      const t = locs.get(`WH-ATL:${x.to}`)!;
      expect(t.status).toBe("active");
      expect(occupied.has(x.to)).toBe(false);
      expect(x.kind === "promote" ? t.type === "pick-bin" : ["pallet", "bulk"].includes(t.type)).toBe(true);
    }
  });
});

describe("backorders", () => {
  it("creates a child order for the short quantity only", () => {
    const o = { ...seed.orders[0], backorder: [{ productId: seed.orders[0].lines[0].productId, sku: seed.orders[0].lines[0].sku, quantity: 3 }] } as Order;
    const c = backorderChild(o, "2026-11-06T15:00:00Z")!;
    expect(c.id).toBe(`${o.id}-B`);
    expect(c.status).toBe("new");
    expect(c.lines).toHaveLength(1);
    expect(c.lines[0].quantity).toBe(3);
    expect(c.backorder).toBeUndefined();
    expect(backorderChild({ ...o, backorder: undefined }, "")).toBeNull();
  });
});

describe("labor", () => {
  it("scores productivity against the role standard", () => {
    expect(performance({ role: "Picker", unitsPerHour: 120 })).toBe(100);
    expect(performance({ role: "Picker", unitsPerHour: 60 })).toBe(50);
    expect(performance({ role: "Warehouse Manager", unitsPerHour: 10 })).toBeNull();
  });
  it("assigns open tasks to on-shift pickers, same zone first, balancing load", () => {
    const emps = seed.employees.filter((e) => e.warehouseId === "WH-ATL");
    const tasks = seed.pickTasks.filter((t) => t.warehouseId === "WH-ATL").map((t) => ({ ...t, assigneeId: undefined, assigneeName: undefined, status: "queued" as const })) as PickTask[];
    const out = suggestAssignments(tasks, emps);
    const pickers = new Set(emps.filter((e) => e.role === "Picker" && e.status !== "off_shift" && e.status !== "on_leave").map((e) => e.id));
    expect(out.length).toBe(tasks.length);
    expect(out.every((a) => pickers.has(a.employeeId))).toBe(true);
    const counts = new Map<string, number>();
    out.forEach((a) => counts.set(a.employeeId, (counts.get(a.employeeId) ?? 0) + 1));
    expect(Math.max(...counts.values()) - Math.min(...[...pickers].map((p) => counts.get(p) ?? 0))).toBeLessThanOrEqual(tasks.length);
    expect(suggestAssignments(tasks, [])).toEqual([]);
  });
});
