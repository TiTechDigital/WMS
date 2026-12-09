import { describe, expect, it } from "vitest";
import { planSlotting, type SlotLoc, type SlotProduct, type SlotStock } from "../src/services/slotting.js";

const loc = (id: string, kind: "pick" | "reserve", x: number | null, capacity = 0, level = 1, extra: Partial<SlotLoc> = {}): SlotLoc => ({ id, code: id.toUpperCase(), kind, capacity, x, y: x === null ? null : 0, level: x === null ? null : level, ...extra });
const prod = (id: string, picks: number, extra: Partial<SlotProduct> = {}): SlotProduct => ({ id, sku: id.toUpperCase(), name: id, picks, units: picks * 2, ...extra });
const st = (productId: string, locationId: string, total: number, reserved = 0, held = false): SlotStock => ({ productId, locationId, total, reserved, held });
const base = { start: { x: 0, y: 0 }, days: 10 };

describe("slotting plan", () => {
  it("swaps a busy product with a slow one that sits closer to the dock", () => {
    const plan = planSlotting([prod("hot", 100), prod("cold", 1)], [loc("p1", "pick", 1), loc("p2", "pick", 40)], [st("hot", "p2", 5), st("cold", "p1", 5)], base);
    expect(plan.basis).toBe("floor_plan");
    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0]).toMatchObject({ kind: "swap", savingM: (100 - 1) * 2 * 39 });
    expect(plan.proposals[0].moves.map((m) => [m.sku, m.from, m.to])).toEqual([["HOT", "P2", "P1"], ["COLD", "P1", "P2"]]);
    expect(plan.currentM).toBe(100 * 2 * 40 + 1 * 2 * 1);
    expect(plan.proposedM).toBe(plan.currentM - plan.savedM);
    expect(plan.savedPerDay).toBe(plan.savedM / 10);
  });

  it("promotes a product picked from reserve into a free pick face, up to the face's capacity", () => {
    const plan = planSlotting([prod("hot", 50)], [loc("r1", "reserve", 60), loc("p1", "pick", 3, 8)], [st("hot", "r1", 30)], base);
    expect(plan.proposals[0]).toMatchObject({ kind: "promote" });
    expect(plan.proposals[0].moves[0]).toMatchObject({ from: "R1", to: "P1", quantity: 8 });
  });

  it("improves a product by moving it to a free face that is closer", () => {
    const plan = planSlotting([prod("hot", 40)], [loc("p1", "pick", 50), loc("p2", "pick", 2)], [st("hot", "p1", 6)], base);
    expect(plan.proposals[0]).toMatchObject({ kind: "improve", savingM: 40 * 2 * 48 });
  });

  it("makes a slow product give up its pick face to reserve when a swap is not possible", () => {
    // r2 can carry at most 1 kg and COLD weighs 5 kg a unit, so the plain swap fails: the slow product goes to the free reserve location instead.
    const plan = planSlotting([prod("hot", 100), prod("cold", 1, { weightKg: 5 })], [loc("r1", "reserve", 30), loc("r2", "reserve", 70, 0, 1, { maxKg: 1 }), loc("p1", "pick", 1)], [st("hot", "r2", 10), st("cold", "p1", 4)], base);
    expect(plan.proposals).toHaveLength(1);
    expect(plan.proposals[0].kind).toBe("demote");
    expect(plan.proposals[0].moves.map((m) => [m.sku, m.from, m.to])).toEqual([["COLD", "P1", "R1"], ["HOT", "R2", "P1"]]);
  });

  it("never moves held stock or units reserved for orders", () => {
    const locs = [loc("r1", "reserve", 60), loc("p1", "pick", 3)];
    expect(planSlotting([prod("hot", 50)], locs, [st("hot", "r1", 30, 0, true)], base).proposals).toEqual([]);
    expect(planSlotting([prod("hot", 50)], locs, [st("hot", "r1", 30, 30)], base).proposals).toEqual([]);
    // Part reserved: the free units move and the rest stays, so the move is partial instead of blocked.
    const part = planSlotting([prod("hot", 50)], locs, [st("hot", "r1", 30, 12)], base).proposals[0];
    expect(part.moves[0]).toMatchObject({ quantity: 18, leftBehind: 12 });
    expect(part.reason).toContain("12 units stay behind");
  });

  it("moves as many units as fit, by units, weight and volume, counting what the location already carries", () => {
    const units = planSlotting([prod("hot", 50)], [loc("p0", "pick", 80), loc("p1", "pick", 3, 2)], [st("hot", "p0", 10)], base).proposals[0];
    expect(units.moves[0].quantity).toBe(2);
    const kg = planSlotting([prod("hot", 50, { weightKg: 4 })], [loc("p0", "pick", 80), loc("p1", "pick", 3, 0, 1, { maxKg: 10 })], [st("hot", "p0", 10)], base).proposals[0];
    expect(kg.moves[0].quantity).toBe(2); // 10 kg / 4 kg
    const m3 = planSlotting([prod("hot", 50, { volM3: 0.25 })], [loc("p0", "pick", 80), loc("p1", "pick", 3, 0, 1, { maxM3: 1 })], [st("hot", "p0", 10)], base).proposals[0];
    expect(m3.moves[0].quantity).toBe(4);
    // Another product already takes 6 of the 8 kg of room, so only one unit of 2 kg fits.
    const shared = planSlotting([prod("hot", 50, { weightKg: 2 }), prod("box", 0, { weightKg: 1, storage: "hazmat" })], [loc("p0", "pick", 80), loc("p1", "pick", 3, 0, 1, { maxKg: 8 })], [st("hot", "p0", 10), st("box", "p1", 6)], base).proposals[0];
    expect(shared.moves[0].quantity).toBe(1);
    expect(planSlotting([prod("hot", 50, { weightKg: 20 })], [loc("p0", "pick", 80), loc("p1", "pick", 3, 0, 1, { maxKg: 10 })], [st("hot", "p0", 10)], base).proposals).toEqual([]); // not even one unit fits
  });

  it("keeps chilled products in cold locations and everything else out of them, and never moves hazmat or high-value stock", () => {
    const locs = [loc("amb", "pick", 90), loc("cold-near", "pick", 2, 0, 1, { pool: "cold" }), loc("cold-far", "pick", 95, 0, 1, { pool: "cold" }), loc("amb-near", "pick", 3)];
    const chilled = planSlotting([prod("milk", 80, { storage: "chilled" })], locs, [st("milk", "cold-far", 5)], base).proposals[0];
    expect(chilled.moves[0].to).toBe("COLD-NEAR");
    const dry = planSlotting([prod("tin", 80)], locs, [st("tin", "amb", 5)], base).proposals[0];
    expect(dry.moves[0].to).toBe("AMB-NEAR"); // not the cold location, although it is nearer the dock
    expect(planSlotting([prod("gas", 80, { storage: "hazmat" })], locs, [st("gas", "amb", 5)], base).proposals).toEqual([]);
    expect(planSlotting([prod("gem", 80, { storage: "high-value" })], locs, [st("gem", "amb", 5)], base).proposals).toEqual([]);
  });

  it("puts products that are ordered together close to each other, even when the dock distance alone would not move them", () => {
    // PEN and INK are in 40 orders together. INK is at 60 m, a free face at 8 m is next to PEN (at 10 m) but a face at 3 m is nearer the dock.
    const products = [prod("pen", 100), prod("ink", 5)];
    const locs = [loc("pen-face", "pick", 10), loc("ink-face", "pick", 60), loc("near-pen", "pick", 8), loc("near-dock", "pick", 3)];
    const stock = [st("pen", "pen-face", 5), st("ink", "ink-face", 5)];
    const lockPen = { ...base, lockedProducts: new Set(["pen"]) }; // PEN stays where it is
    const alone = planSlotting(products, locs, stock, lockPen);
    expect(alone.proposals.find((p) => p.moves[0].sku === "INK")?.moves[0].to).toBe("NEAR-DOCK");
    const together = planSlotting(products, locs, stock, { ...lockPen, affinity: [{ a: "pen", b: "ink", n: 40 }] });
    expect(together.proposals.find((p) => p.moves[0].sku === "INK")?.moves[0].to).toBe("NEAR-PEN");
    expect(together.pairs[0]).toMatchObject({ skuA: "PEN", skuB: "INK", orders: 40, nowM: 50, afterM: 2 });
  });

  it("ignores moves that save less than the minimum, and keeps every product and location to one move", () => {
    const small = planSlotting([prod("a", 1)], [loc("p1", "pick", 20), loc("p2", "pick", 19)], [st("a", "p1", 1)], base);
    expect(small.proposals).toEqual([]);
    const many = planSlotting([prod("a", 100), prod("b", 90)], [loc("r1", "reserve", 60), loc("r2", "reserve", 61), loc("p1", "pick", 2)], [st("a", "r1", 3), st("b", "r2", 3)], base);
    expect(many.proposals).toHaveLength(1); // only one free face
    expect(many.proposals[0].moves[0].sku).toBe("A");
  });

  it("classes products A, B, C by share of picks and D when never picked", () => {
    const plan = planSlotting([prod("a", 80), prod("b", 15), prod("c", 5), prod("d", 0)], [loc("p1", "pick", 1)], [st("a", "p1", 1), st("d", "p1", 1)], base);
    expect(plan.classes.map((x) => [x.sku, x.abc])).toEqual([["A", "A"], ["B", "B"], ["C", "C"], ["D", "D"]]);
    expect(plan.classes[0].share).toBeCloseTo(0.8);
  });

  it("falls back to location codes when the floor plan is missing, and says so", () => {
    const plan = planSlotting([prod("hot", 100), prod("cold", 1)], [loc("p1", "pick", null), loc("p2", "pick", null)], [st("hot", "p2", 5), st("cold", "p1", 5)], base);
    expect(plan.basis).toBe("location_codes");
    expect(plan.proposals[0].kind).toBe("swap");
  });

  it("shelves above waist height cost more, and the same data gives the same plan", () => {
    const locs = [loc("hi", "pick", 5, 0, 5), loc("lo", "pick", 8, 0, 1)];
    const a = planSlotting([prod("hot", 100), prod("cold", 1)], locs, [st("hot", "hi", 4), st("cold", "lo", 4)], base);
    expect(a.proposals[0].kind).toBe("swap"); // hi costs 5 + 9 = 14 m, lo costs 8 m
    expect(planSlotting([prod("cold", 1), prod("hot", 100)], [...locs].reverse(), [st("cold", "lo", 4), st("hot", "hi", 4)], base)).toEqual(a);
  });

  it("respects the move limit and leaves out products that already have an open move", () => {
    const products = [prod("a", 100), prod("b", 90), prod("c", 80)];
    const locs = [loc("r1", "reserve", 60), loc("r2", "reserve", 61), loc("r3", "reserve", 62), loc("p1", "pick", 1), loc("p2", "pick", 2), loc("p3", "pick", 3)];
    const stock = [st("a", "r1", 2), st("b", "r2", 2), st("c", "r3", 2)];
    expect(planSlotting(products, locs, stock, base).proposals).toHaveLength(3);
    expect(planSlotting(products, locs, stock, { ...base, maxMoves: 2 }).proposals).toHaveLength(2);
    expect(planSlotting(products, locs, stock, { ...base, lockedProducts: new Set(["a"]), takenLocations: new Set(["p1"]) }).proposals.map((p) => p.moves[0].sku)).toEqual(["B", "C"]);
  });
});
