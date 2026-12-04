import { describe, expect, it } from "vitest";
import { bayAt, bayOccupancy, bayRect, commit, duplicate, heat, hitTest, moveItem, newItem, nextCode, problems, rackBays, rectFrom, redo, resizeItem, rotate, snap, startHistory, undo, type PlanItem } from "@/lib/domain/floor-plan";

const rack = (over: Partial<PlanItem> = {}, props: Record<string, unknown> = {}): PlanItem => ({ id: "r1", kind: "rack", x: 10, y: 10, w: 10.8, h: 1.2, label: "Rack R1", props: { prefix: "R1", bays: 4, levels: 3, type: "pallet", capacity: 480, ...props }, ...over });

describe("snapping and rectangles", () => {
  it("snaps to the grid", () => {
    expect(snap(1.3, 0.5)).toBe(1.5);
    expect(snap(1.2, 0.5)).toBe(1);
    expect(snap(1.234, 0)).toBe(1.23);
  });
  it("makes a positive rectangle whichever way it is dragged, kept inside the plan", () => {
    expect(rectFrom({ x: 5, y: 5 }, { x: 2, y: 1 }, 0.5, { w: 20, h: 10 })).toEqual({ x: 2, y: 1, w: 3, h: 4 });
    expect(rectFrom({ x: 5, y: 5 }, { x: 99, y: -4 }, 0.5, { w: 20, h: 10 })).toEqual({ x: 5, y: 0, w: 15, h: 5 });
  });
});

describe("racks and bays", () => {
  it("splits a rack into bays along its long side", () => {
    expect(bayRect(rack(), 1)).toEqual({ x: 10, y: 10, w: 2.7, h: 1.2 });
    expect(bayRect(rack(), 4).x).toBeCloseTo(18.1);
    const tall = rack({ w: 1.2, h: 10.8 });
    expect(bayRect(tall, 2)).toMatchObject({ x: 10, w: 1.2 });
    expect(bayRect(tall, 2).y).toBeCloseTo(12.7);
  });
  it("finds the bay under a point", () => {
    expect(bayAt(rack(), 10.1, 10.5)).toBe(1);
    expect(bayAt(rack(), 15, 10.5)).toBe(2);
    expect(bayAt(rack(), 20.79, 10.5)).toBe(4);
    expect(bayAt(rack(), 30, 10)).toBeNull();
  });
  it("a new rack gets a bay count from its length, a free code and sensible levels", () => {
    const first = newItem("rack", { x: 0, y: 0, w: 10.8, h: 1.2 }, [], "pallet");
    expect(first.props).toMatchObject({ prefix: "R1", bays: 4, levels: 4, type: "pallet", capacity: 480 });
    const second = newItem("rack", { x: 0, y: 5, w: 5.4, h: 1.2 }, [first], "pick-bin");
    expect(second.props.prefix).toBe("R2");
    expect(second.props.bays).toBe(3);
    expect(newItem("rack", { x: 0, y: 0, w: 9, h: 6 }, [], "bulk").props.levels).toBe(1);
  });
  it("hands out the next free code", () => {
    expect(nextCode([rack(), rack({ id: "r2" }, { prefix: "R2" })], "rack")).toBe("R3");
    expect(nextCode([], "zone")).toBe("Z1");
  });
  it("duplicates with its own code and rotates about its centre", () => {
    const copy = duplicate(rack(), [rack()], 0.5);
    expect(copy.id).not.toBe("r1");
    expect(copy.props.prefix).toBe("R2");
    expect(copy.x).toBe(11);
    const turned = rotate(rack({ x: 10, y: 10, w: 10, h: 2 }), 0.5);
    expect(turned).toMatchObject({ w: 2, h: 10, x: 14, y: 6 });
    expect(rackBays(turned)).toBe(4);
  });
});

describe("moving and resizing", () => {
  const b = { w: 40, h: 30 };
  it("moves on the grid and stays inside", () => {
    expect(moveItem(rack(), 1.3, -0.2, 0.5, b)).toMatchObject({ x: 11.5, y: 10 });
    expect(moveItem(rack(), 100, 100, 0.5, b)).toMatchObject({ x: 29.2, y: 28.8 });
    expect(moveItem(rack(), -100, -100, 0.5, b)).toMatchObject({ x: 0, y: 0 });
  });
  it("resizes from any handle without turning inside out", () => {
    const r = rack({ x: 10, y: 10, w: 10, h: 2 });
    expect(resizeItem(r, "e", 2, 0, 0.5, b)).toMatchObject({ x: 10, w: 12 });
    expect(resizeItem(r, "w", -2, 0, 0.5, b)).toMatchObject({ x: 8, w: 12 });
    expect(resizeItem(r, "s", 0, 3, 0.5, b)).toMatchObject({ y: 10, h: 5 });
    expect(resizeItem(r, "nw", -1, -1, 0.5, b)).toMatchObject({ x: 9, y: 9, w: 11, h: 3 });
    const squashed = resizeItem(r, "e", -50, 0, 0.5, b);
    expect(squashed.w).toBeGreaterThan(0);
    expect(squashed.x).toBe(10);
  });
});

describe("clicking", () => {
  const zone: PlanItem = { id: "z", kind: "zone", x: 0, y: 0, w: 30, h: 20, label: "Zone", props: { code: "Z1", type: "pallet" } };
  it("prefers the rack inside a zone, but a zone answers on its edge and title", () => {
    const items = [zone, rack()];
    expect(hitTest(items, 12, 10.5)?.id).toBe("r1");
    expect(hitTest(items, 25, 15)).toBeNull();      // empty middle of the zone: clicking there selects nothing
    expect(hitTest(items, 5, 1)?.id).toBe("z");      // its title strip
    expect(hitTest(items, 0.3, 10)?.id).toBe("z");   // its edge
    expect(hitTest(items, 50, 50)).toBeNull();
  });
});

describe("checks", () => {
  const s = { widthM: 40, heightM: 30 };
  it("finds duplicates, things outside the plan and overlaps", () => {
    const a = rack(), b = rack({ id: "r2", x: 25 }, {});
    expect(problems([a, b], s).some((p) => p.blocking && /Two racks use the code R1/.test(p.message))).toBe(true);
    expect(problems([rack({ x: 35 })], s).some((p) => p.blocking && /outside/.test(p.message))).toBe(true);
    expect(problems([a, rack({ id: "r3", x: 12 }, { prefix: "R3" })], s).some((p) => !p.blocking && /overlaps/.test(p.message))).toBe(true);
    expect(problems([a, rack({ id: "r4", y: 20 }, { prefix: "R4" })], s)).toEqual([]);
    expect(problems([rack({}, { prefix: "bad code" })], s).some((p) => p.blocking)).toBe(true);
  });
});

describe("stock on the plan", () => {
  it("adds up each bay over its levels", () => {
    const locs = [{ id: "a", code: "R1-01-01", capacity: 100, occupied: 100, status: "active" }, { id: "b", code: "R1-01-02", capacity: 100, occupied: 0, status: "active" }, { id: "c", code: "R1-02-01", capacity: 50, occupied: 10, status: "active" }];
    const m = bayOccupancy([{ locationId: "a", itemId: "r1", bay: 1, level: 1 }, { locationId: "b", itemId: "r1", bay: 1, level: 2 }, { locationId: "c", itemId: "r1", bay: 2, level: 1 }, { locationId: "gone", itemId: "r1", bay: 3, level: 1 }], locs);
    expect(m.get("r1|1")).toMatchObject({ occupied: 100, capacity: 200, pct: 50 });
    expect(m.get("r1|1")!.locations.map((l) => l.level)).toEqual([2, 1]);
    expect(m.get("r1|2")!.pct).toBe(20);
    expect(m.has("r1|3")).toBe(false);
  });
  it("colours from light to dark", () => {
    expect(heat(0)).toBe("#ffffff");
    expect(heat(10)).not.toBe(heat(95));
    expect(heat(95)).toBe("#1b4fc4");
  });
});

describe("undo and redo", () => {
  it("steps back and forward, and ignores changes that change nothing", () => {
    let h = startHistory<number[]>([1]);
    h = commit(h, [1, 2]); h = commit(h, [1, 2]); h = commit(h, [1, 2, 3]);
    expect(h.past).toHaveLength(2);
    h = undo(h);
    expect(h.present).toEqual([1, 2]);
    h = undo(h); h = undo(h);
    expect(h.present).toEqual([1]);
    h = redo(h);
    expect(h.present).toEqual([1, 2]);
    expect(commit(h, [9]).future).toEqual([]);
  });
});
