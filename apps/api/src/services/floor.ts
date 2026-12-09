import type { Db, Tx } from "../db.js";

/** What the floor plan tells us: the zones drawn on it and where a walk starts (the first dock door, else the plan's corner). */
export interface Geo { zones: { x: number; y: number; w: number; h: number; code: string }[]; start: { x: number; y: number } }

export async function loadGeo(db: Db | Tx, tenantId: string, siteId: string): Promise<Geo> {
  const items = (await db.query("SELECT kind, x::float8 AS x, y::float8 AS y, w::float8 AS w, h::float8 AS h, label, props FROM layout_items WHERE tenant_id = $1 AND site_id = $2 AND kind IN ('zone','door') ORDER BY label, id", [tenantId, siteId])).rows as { kind: string; x: number; y: number; w: number; h: number; label: string; props: Record<string, unknown> }[];
  const doors = items.filter((i) => i.kind === "door");
  const door = doors.find((d) => d.props.type === "dock") ?? doors[0];
  return { zones: items.filter((i) => i.kind === "zone").map((z) => ({ x: z.x, y: z.y, w: z.w, h: z.h, code: String(z.props.code ?? z.label ?? "") })).filter((z) => z.code), start: door ? { x: door.x + door.w / 2, y: door.y + door.h / 2 } : { x: 0, y: 0 } };
}

export interface RackSpot { rx: number | null; ry: number | null; rw: number | null; rh: number | null; bay: number | null; rackProps: Record<string, unknown> | null }
/** Where a stock location is on the floor: the middle of its bay along the rack. Null when it is not placed on the plan. */
export function spotOf(r: RackSpot): { x: number; y: number } | null {
  if (r.rx === null || r.ry === null || r.rw === null || r.rh === null || r.bay === null) return null;
  const bays = Math.max(1, Number(r.rackProps?.bays) || 1), f = (Math.min(r.bay, bays) - 0.5) / bays;
  return r.rw >= r.rh ? { x: r.rx + f * r.rw, y: r.ry + r.rh / 2 } : { x: r.rx + r.rw / 2, y: r.ry + f * r.rh };
}
