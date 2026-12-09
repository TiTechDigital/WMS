import { describe, expect, it } from "vitest";
import { routeOrder } from "../src/services/pick-path.js";

const p = (key: string, x: number | null, y: number | null) => ({ key, code: key, x, y });

describe("pick path", () => {
  it("walks to the nearest stop each time, starting from the start point", () => {
    expect(routeOrder([p("far", 30, 0), p("mid", 10, 0), p("near", 2, 0)], { x: 0, y: 0 })).toEqual(["near", "mid", "far"]);
  });
  it("puts locations that are not on the plan last, in code order", () => {
    expect(routeOrder([p("B-10", null, null), p("B-2", null, null), p("A", 5, 5)], { x: 0, y: 0 })).toEqual(["A", "B-2", "B-10"]);
  });
  it("gives the same route for the same input, whatever the order it arrives in", () => {
    const pts = [p("a", 4, 0), p("b", 4, 8), p("c", 0, 4), p("d", 8, 4)];
    expect(routeOrder(pts, { x: 0, y: 0 })).toEqual(routeOrder([...pts].reverse(), { x: 0, y: 0 }));
  });
  it("shortens a route that crosses itself", () => {
    const route = routeOrder([p("p1", 1, 0), p("p2", 10, 0), p("p3", 11, 5), p("p4", 2, 5)], { x: 0, y: 0 });
    const pts: Record<string, [number, number]> = { p1: [1, 0], p2: [10, 0], p3: [11, 5], p4: [2, 5] };
    const len = (r: string[]) => r.reduce((s, k, i) => { const [x, y] = pts[k], [px, py] = i ? pts[r[i - 1]] : [0, 0]; return s + Math.abs(x - px) + Math.abs(y - py); }, 0);
    expect(len(route)).toBeLessThanOrEqual(len(["p1", "p2", "p3", "p4"]));
    expect(route).toHaveLength(4);
  });
  it("handles an empty list", () => { expect(routeOrder([], { x: 0, y: 0 })).toEqual([]); });
});
