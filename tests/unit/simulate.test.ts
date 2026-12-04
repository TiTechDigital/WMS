import { describe, expect, it } from "vitest";
import { getSeed } from "@/data";
import { simulateRules } from "@/lib/domain/simulate";
import { DEFAULT_RULES } from "@/lib/domain/rules";
import { REFERENCE_NOW } from "@/lib/constants";

const s = getSeed();
const run = (rules = DEFAULT_RULES) => simulateRules(rules, { orders: s.orders, inventory: s.inventory, locations: s.locations, warehouseId: "WH-ATL", now: REFERENCE_NOW });

describe("simulateRules", () => {
  const base = run();
  it("is deterministic and does not touch the inputs", () => {
    const before = JSON.stringify(s.inventory.map((r) => [r.id, r.reserved, r.available]));
    expect(run()).toEqual(base);
    expect(JSON.stringify(s.inventory.map((r) => [r.id, r.reserved, r.available]))).toBe(before);
  });
  it("accounts for every open order exactly once", () => {
    expect(base.orders).toBeGreaterThan(0);
    expect(base.fullyAllocated + base.partial + base.held).toBe(base.orders);
    expect(base.unitsAllocated).toBeLessThanOrEqual(base.unitsRequested);
    expect(base.fillRatePct).toBeGreaterThanOrEqual(0);
    expect(base.fillRatePct).toBeLessThanOrEqual(100);
  });
  it("forbidding partial allocation cannot raise the units allocated", () => {
    const strict = run({ ...DEFAULT_RULES, allocation: { ...DEFAULT_RULES.allocation, allowPartial: false } });
    expect(strict.unitsAllocated).toBeLessThanOrEqual(base.unitsAllocated);
    expect(strict.partial).toBe(0);
  });
  it("a longer required shelf life cannot raise the fill rate", () => {
    const picky = run({ ...DEFAULT_RULES, allocation: { ...DEFAULT_RULES.allocation, minShelfLifeDays: 365 } });
    expect(picky.unitsAllocated).toBeLessThanOrEqual(base.unitsAllocated);
  });
  it("smaller waves mean at least as many waves, and a higher trigger means at least as many replenishments", () => {
    expect(run({ ...DEFAULT_RULES, wave: { ...DEFAULT_RULES.wave, maxOrders: 3 } }).waves).toBeGreaterThanOrEqual(base.waves);
    expect(run({ ...DEFAULT_RULES, replenishment: { ...DEFAULT_RULES.replenishment, triggerPct: 90, targetPct: 95 } }).replenishments).toBeGreaterThanOrEqual(base.replenishments);
  });
});
