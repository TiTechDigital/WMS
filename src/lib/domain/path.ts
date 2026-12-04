import { pathCost, sequenceByPath } from "./planning";

const MAX_OPT = 60;

/**
 * Pick order: start from the serpentine route, then improve it with 2-opt on the walking-cost model.
 * The result is never costlier than the serpentine route and always a permutation of the input.
 */
export function optimizePath<T extends { locationCode: string }>(lines: T[]): T[] {
  const base = sequenceByPath(lines);
  if (base.length < 4 || base.length > MAX_OPT) return base;
  let best = base;
  let bestCost = pathCost(best);
  let improved = true;
  let guard = 0;
  while (improved && guard++ < 50) {
    improved = false;
    for (let i = 1; i < best.length - 1; i++) {
      for (let j = i + 1; j < best.length; j++) {
        const cand = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
        const c = pathCost(cand);
        if (c < bestCost) { best = cand; bestCost = c; improved = true; }
      }
    }
  }
  return best;
}
