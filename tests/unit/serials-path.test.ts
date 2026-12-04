import { describe, expect, it } from "vitest";
import { MAX_BATCH, canTransition, parseSerials, serialCapacity } from "@/lib/domain/serials";
import { optimizePath } from "@/lib/domain/path";
import { pathCost, sequenceByPath } from "@/lib/domain/planning";
import { getSeed } from "@/data";
import type { SerialUnit } from "@/types";

describe("parseSerials", () => {
  it("splits on whitespace, commas and semicolons, uppercases and de-duplicates", () => {
    expect(parseSerials("ab-123, ab-124;\nab-125  ab-123")).toEqual({ serials: ["AB-123", "AB-124", "AB-125"], errors: ["AB-123: repeated in this list."] });
  });
  it("reports invalid serials and oversized batches", () => {
    expect(parseSerials("a, -bad, ok-1, x y").errors).toHaveLength(4);
    const many = Array.from({ length: MAX_BATCH + 1 }, (_, i) => `SN-${String(i).padStart(4, "0")}`).join(" ");
    expect(parseSerials(many).errors).toEqual([`At most ${MAX_BATCH} serials per batch.`]);
    expect(parseSerials("")).toEqual({ serials: [], errors: [] });
  });
});

describe("serial lifecycle", () => {
  it("allows only forward transitions", () => {
    expect(canTransition("in_stock", "shipped")).toBe(true);
    expect(canTransition("shipped", "returned")).toBe(true);
    expect(canTransition("returned", "in_stock")).toBe(true);
    expect(canTransition("shipped", "in_stock")).toBe(false);
    expect(canTransition("scrapped", "in_stock")).toBe(false);
    expect(canTransition("in_stock", "returned")).toBe(false);
  });
  it("capacity is on-hand minus serials already in stock", () => {
    const u = (status: SerialUnit["status"], n: number): SerialUnit[] => Array.from({ length: n }, (_, i) => ({ serial: `S${status}${i}`, warehouseId: "WH-ATL", productId: "p", status }) as SerialUnit);
    expect(serialCapacity([...u("in_stock", 3), ...u("shipped", 5)], "WH-ATL", "p", 10)).toBe(7);
    expect(serialCapacity(u("in_stock", 12), "WH-ATL", "p", 10)).toBe(0);
    expect(serialCapacity(u("in_stock", 3), "WH-DAL", "p", 10)).toBe(10);
  });
});

describe("optimizePath", () => {
  const s = getSeed();
  const locs = s.locations.filter((l) => l.warehouseId === "WH-ATL" && l.type === "pick-bin").map((l) => ({ locationCode: l.code }));
  const sample = (n: number, seed: number) => Array.from({ length: n }, (_, i) => locs[(i * 7919 + seed * 104729) % locs.length]);
  it("is a permutation and never costlier than the serpentine route", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const lines = sample(4 + (seed % 14), seed).map((l, i) => ({ ...l, id: i }));
      const opt = optimizePath(lines);
      expect(opt.map((x) => x.id).sort((a, b) => a - b)).toEqual(lines.map((x) => x.id).sort((a, b) => a - b));
      expect(pathCost(opt)).toBeLessThanOrEqual(pathCost(sequenceByPath(lines)));
    }
  });
  it("actually improves some routes", () => {
    let better = 0;
    for (let seed = 1; seed <= 40; seed++) {
      const lines = sample(12, seed);
      if (pathCost(optimizePath(lines)) < pathCost(sequenceByPath(lines))) better++;
    }
    expect(better).toBeGreaterThan(0);
  });
  it("handles tiny and huge inputs", () => {
    expect(optimizePath([])).toEqual([]);
    expect(optimizePath([{ locationCode: "ATL-A-01-01-A-01" }])).toHaveLength(1);
    expect(optimizePath(sample(100, 3))).toHaveLength(100);
  });
});
