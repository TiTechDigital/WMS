import { randomUUID } from "node:crypto";

/** Floor plan geometry, all in metres. Used to draw a first plan for data that already exists (demo and generated data); people then edit it. */
export type RackType = "pick-bin" | "pallet" | "bulk" | "cold" | "staging" | "dock";
export interface PlanItem { id: string; kind: "zone" | "rack" | "wall" | "label"; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> }
export interface RackSpec { prefix: string; label: string; bays: number; levels: number; type: RackType; capacity: number }
export interface ZoneSpec { code: string; name: string; type: RackType; temperature?: string; racks: RackSpec[] }

/** Typical bay width and rack depth for each kind of storage. */
export const BAY_WIDTH: Record<RackType, number> = { "pick-bin": 1.8, pallet: 2.7, bulk: 3, cold: 2.7, staging: 2.4, dock: 3.6 };
export const RACK_DEPTH: Record<RackType, number> = { "pick-bin": 0.9, pallet: 1.2, bulk: 6, cold: 1.2, staging: 2.4, dock: 1.6 };
export const ZONE_COLOR: Record<RackType, string> = { "pick-bin": "#2563eb", pallet: "#7c3aed", bulk: "#d97706", cold: "#0891b2", staging: "#16a34a", dock: "#64748b" };

const AISLE = 3;       // clear walking/forklift space between rows of racks
const PAD = 1.5;       // space between a zone's outline and what is inside
const LABEL = 1.8;     // room above a zone for its name
const GAP = 3;         // space between zones
const MAX_ROWS = 6;    // racks stacked before starting a new column inside a zone
const r1 = (n: number) => Math.round(n * 10) / 10;

export interface Arranged { items: PlanItem[]; rackIds: Map<string, string>; width: number; height: number }

/** Lay zones out left to right, wrapping to a new row when they would pass `maxWidth`. Each rack becomes a horizontal run of bays. */
export function arrange(zones: ZoneSpec[], origin: { x: number; y: number }, maxWidth = 70): Arranged {
  const items: PlanItem[] = [];
  const rackIds = new Map<string, string>();
  let cx = origin.x, cy = origin.y, rowBottom = origin.y, width = 0;
  for (const z of zones) {
    // Pack the zone's racks into columns of at most MAX_ROWS.
    const cols: RackSpec[][] = [];
    z.racks.forEach((r, i) => { if (i % MAX_ROWS === 0) cols.push([]); cols[cols.length - 1].push(r); });
    const colW = cols.map((c) => Math.max(...c.map((r) => r.bays * BAY_WIDTH[r.type])));
    const colH = cols.map((c) => c.reduce((s, r, i) => s + RACK_DEPTH[r.type] + (i ? AISLE : 0), 0));
    const innerW = colW.reduce((s, w, i) => s + w + (i ? AISLE : 0), 0);
    const innerH = Math.max(0, ...colH);
    const zoneW = r1(innerW + PAD * 2), zoneH = r1(innerH + PAD * 2 + LABEL);
    if (cx > origin.x && cx + zoneW > origin.x + maxWidth) { cx = origin.x; cy = rowBottom + GAP; }
    items.push({ id: randomUUID(), kind: "zone", x: r1(cx), y: r1(cy), w: zoneW, h: zoneH, label: z.name, props: { code: z.code, type: z.type, color: ZONE_COLOR[z.type], ...(z.temperature ? { temperature: z.temperature } : {}) } });
    let rx = cx + PAD;
    cols.forEach((col, ci) => {
      let ry = cy + PAD + LABEL;
      for (const r of col) {
        const id = randomUUID();
        rackIds.set(r.prefix, id);
        items.push({ id, kind: "rack", x: r1(rx), y: r1(ry), w: r1(r.bays * BAY_WIDTH[r.type]), h: RACK_DEPTH[r.type], label: r.label, props: { prefix: r.prefix, bays: r.bays, levels: r.levels, type: r.type, capacity: r.capacity, zone: z.code } });
        ry += RACK_DEPTH[r.type] + AISLE;
      }
      rx += colW[ci] + AISLE;
    });
    cx += zoneW + GAP;
    rowBottom = Math.max(rowBottom, cy + zoneH);
    width = Math.max(width, cx - GAP - origin.x);
  }
  return { items, rackIds, width: r1(width), height: r1(rowBottom - origin.y) };
}

/** Four thin walls just inside the edge of the canvas. */
export function outerWalls(widthM: number, heightM: number): PlanItem[] {
  const t = 0.3;
  const wall = (x: number, y: number, w: number, h: number): PlanItem => ({ id: randomUUID(), kind: "wall", x, y, w, h, label: "", props: {} });
  return [wall(0, 0, widthM, t), wall(0, heightM - t, widthM, t), wall(0, t, t, heightM - 2 * t), wall(widthM - t, t, t, heightM - 2 * t)];
}
