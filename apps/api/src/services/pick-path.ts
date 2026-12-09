/**
 * Walking order for a pick list. Locations that are placed on the floor plan are visited by always going to the nearest next stop
 * (Manhattan distance, like walking between racks), then the route is shortened by reversing stretches that cross over itself (2-opt).
 * Locations not on the plan cannot be measured, so they come last, in code order. The same input always gives the same route.
 */
export interface PathPoint { key: string; code: string; x: number | null; y: number | null }

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export function routeOrder(points: PathPoint[], start: { x: number; y: number }): string[] {
  const placed = points.filter((p): p is PathPoint & { x: number; y: number } => p.x !== null && p.y !== null).sort((a, b) => collator.compare(a.code, b.code));
  const loose = points.filter((p) => p.x === null || p.y === null).sort((a, b) => collator.compare(a.code, b.code));
  const left = [...placed], route: (PathPoint & { x: number; y: number })[] = [];
  let here = start;
  while (left.length) {
    let best = 0;
    for (let i = 1; i < left.length; i++) if (dist(here, left[i]) < dist(here, left[best])) best = i;
    const [next] = left.splice(best, 1);
    route.push(next); here = next;
  }
  // 2-opt on the open path that begins at `start`: reverse route[i..j] when that makes the walk shorter.
  const len = (r: typeof route) => r.reduce((s, p, i) => s + dist(i === 0 ? start : r[i - 1], p), 0);
  if (route.length <= 400) {
    for (let pass = 0, improved = true; improved && pass < 20; pass++) {
      improved = false;
      for (let i = 0; i < route.length - 1; i++) for (let j = i + 1; j < route.length; j++) {
        const cand = [...route.slice(0, i), ...route.slice(i, j + 1).reverse(), ...route.slice(j + 1)];
        if (len(cand) < len(route) - 1e-9) { route.splice(0, route.length, ...cand); improved = true; }
      }
    }
  }
  return [...route, ...loose].map((p) => p.key);
}
