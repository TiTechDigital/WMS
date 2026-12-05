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

import { activityByBay, align, bbox, distribute, hotColor, hotThresholds, inBand, moveMany, nextRackCodes, rackOccupancy, repeatRack, SIZE_PRESETS, startPlan, TEMPLATES, bayOccupancy as bayOcc, problems as plansProblems } from "@/lib/domain/floor-plan";

describe("several shapes at once", () => {
  const mk = (id: string, x: number, y: number, w = 4, h = 1): PlanItem => ({ id, kind: "rack", x, y, w, h, label: id, props: { prefix: id, bays: 2, levels: 1, type: "pallet", capacity: 10 } });
  const items = [mk("A", 2, 2), mk("B", 10, 5), mk("C", 20, 9, 2, 2)];

  it("a rubber band catches what it touches, but a zone only when it is wholly inside", () => {
    const zone: PlanItem = { id: "Z", kind: "zone", x: 0, y: 0, w: 30, h: 20, label: "Z", props: {} };
    expect(inBand([...items, zone], { x: 0, y: 0, w: 12, h: 8 }).map((i) => i.id).sort()).toEqual(["A", "B"]);
    expect(inBand([...items, zone], { x: -1, y: -1, w: 40, h: 40 }).map((i) => i.id)).toContain("Z");
  });

  it("moves a group together and keeps it inside the plan", () => {
    const moved = moveMany(items, new Set(["A", "B"]), 3, 1, 0.5, { w: 40, h: 30 });
    expect(moved.find((i) => i.id === "A")).toMatchObject({ x: 5, y: 3 });
    expect(moved.find((i) => i.id === "B")).toMatchObject({ x: 13, y: 6 });
    expect(moved.find((i) => i.id === "C")).toMatchObject({ x: 20, y: 9 });
    const wall = moveMany(items, new Set(["A", "B"]), 500, -500, 0.5, { w: 40, h: 30 });
    const box = bbox(wall.filter((i) => i.id !== "C"))!;
    expect(box.x + box.w).toBeLessThanOrEqual(40);
    expect(box.y).toBe(0);
    expect(box.w).toBe(12); // the group kept its shape
  });

  it("aligns and distributes", () => {
    expect(align(items, new Set(["A", "B"]), "left").filter((i) => i.id !== "C").map((i) => i.x)).toEqual([2, 2]);
    expect(align(items, new Set(["A", "B", "C"]), "right").map((i) => i.x + i.w)).toEqual([22, 22, 22]);
    const row = [mk("P", 0, 0), mk("Q", 5, 0), mk("R", 30, 0)];
    const even = distribute(row, new Set(["P", "Q", "R"]), "x");
    expect(even.map((i) => i.x)).toEqual([0, 15, 30]); // equal gaps of 11
    expect(distribute(row.slice(0, 2), new Set(["P", "Q"]), "x")).toEqual(row.slice(0, 2)); // needs three
  });
});

describe("repeating a rack", () => {
  const src: PlanItem = { id: "src", kind: "rack", x: 2, y: 2, w: 10.8, h: 1.2, label: "Rack A01", props: { prefix: "A01", bays: 4, levels: 3, type: "pallet", capacity: 480 } };

  it("continues the numbering and never reuses a code", () => {
    expect(nextRackCodes([src], "A01", 3)).toEqual(["A02", "A03", "A04"]);
    const withA03 = [src, { ...src, id: "x", props: { ...src.props, prefix: "A03" } }];
    expect(nextRackCodes(withA03, "A01", 3)).toEqual(["A02", "A04", "A05"]);
    expect(nextRackCodes([], "R7", 2)).toEqual(["R1", "R2"]);
  });

  it("lays out a grid with an aisle between rows", () => {
    const { created, skipped } = repeatRack(src, [src], { cols: 2, rows: 3, gapX: 1, aisle: 3, backToBack: false }, { w: 100, h: 100 });
    expect(skipped).toBe(0);
    expect(created).toHaveLength(5);
    expect(created.map((c) => [c.x, c.y])).toEqual([[13.8, 2], [2, 6.2], [13.8, 6.2], [2, 10.4], [13.8, 10.4]]);
    expect(new Set(created.map((c) => c.id)).size).toBe(5);
    expect(created.map((c) => c.props.prefix)).toEqual(["A02", "A03", "A04", "A05", "A06"]);
    expect(plansProblems([src, ...created], { widthM: 100, heightM: 100 }).filter((p) => !p.blocking)).toEqual([]);
  });

  it("puts rows back to back in pairs, with the aisle between pairs", () => {
    const { created } = repeatRack(src, [src], { cols: 1, rows: 4, gapX: 0, aisle: 3, backToBack: true }, { w: 100, h: 100 });
    expect(created.map((c) => c.y)).toEqual([3.2, 7.4, 8.6]); // a pair touches, the next pair is one aisle further
    expect(plansProblems([src, ...created], { widthM: 100, heightM: 100 }).filter((p) => !p.blocking)).toEqual([]);
  });

  it("leaves out copies that would not fit and says how many", () => {
    const { created, skipped } = repeatRack(src, [src], { cols: 10, rows: 1, gapX: 0, aisle: 3, backToBack: false }, { w: 40, h: 20 });
    expect(created.length + skipped).toBe(9);
    expect(skipped).toBeGreaterThan(0);
    for (const c of created) expect(c.x + c.w).toBeLessThanOrEqual(40);
  });
});

describe("starting a plan", () => {
  it("every template fits every size, with unique codes and no racks on top of each other", () => {
    for (const t of TEMPLATES) for (const s of SIZE_PRESETS) {
      const items = startPlan(t.id, s.w, s.h);
      expect(items.length, `${t.id} ${s.w}x${s.h}`).toBeGreaterThanOrEqual(4);
      expect(plansProblems(items, { widthM: s.w, heightM: s.h }), `${t.id} ${s.w}x${s.h}`).toEqual([]);
    }
    const big = startPlan("distribution", 150, 100);
    expect(big.filter((i) => i.kind === "rack").length).toBeGreaterThan(80);
    expect(startPlan("distribution", 300, 200).filter((i) => i.kind === "rack").length).toBeGreaterThan(150);
    expect(big.filter((i) => i.kind === "zone").map((z) => z.props.code).sort()).toEqual(["CR", "PK", "PL", "RC", "SH"]);
    expect(big.some((i) => i.kind === "door")).toBe(true);
  });
});

describe("seeing a big plan", () => {
  const rack: PlanItem = { id: "r1", kind: "rack", x: 0, y: 0, w: 5, h: 1, label: "", props: { prefix: "A", bays: 2, levels: 1 } };
  const locs = [{ id: "l1", code: "A-01-01", capacity: 100, occupied: 50, status: "active" }, { id: "l2", code: "A-02-01", capacity: 100, occupied: 100, status: "active" }];
  const placements = [{ locationId: "l1", itemId: "r1", bay: 1, level: 1 }, { locationId: "l2", itemId: "r1", bay: 2, level: 1 }];

  it("totals a rack over its bays", () => {
    const r = rackOccupancy(bayOcc(placements, locs)).get("r1")!;
    expect(r).toMatchObject({ occupied: 150, capacity: 200, placed: 2 });
    expect(r.pct).toBe(75);
    void rack;
  });

  it("colours picking activity relative to the busiest bays", () => {
    const a = activityByBay(placements, [{ locationId: "l1", units: 10 }, { locationId: "l2", units: 500 }, { locationId: "gone", units: 9 }]);
    expect([...a.values()]).toEqual([10, 500]);
    const cuts = hotThresholds([...a.values(), 20, 30, 40, 50, 60, 70, 80]);
    expect(hotColor(0, cuts)).toBe("#ffffff");
    expect(hotColor(500, cuts)).not.toBe(hotColor(10, cuts));
    expect(hotThresholds([0, 0])).toEqual([]);
  });
});
