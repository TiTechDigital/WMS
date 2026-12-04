import type { Db, Tx } from "../db.js";
import { withTx } from "../db.js";
import { LAYOUTS } from "@/data/warehouse";
import { arrange, outerWalls, type RackSpec, type RackType, type ZoneSpec } from "./plan.js";

/** Same bulk helper idea as the seeds: one statement for many placements. */
async function place(tx: Tx, rows: { id: string; item: string; bay: number; level: number }[]) {
  for (let i = 0; i < rows.length; i += 2000) {
    const p = rows.slice(i, i + 2000);
    await tx.query(
      `UPDATE locations l SET layout_item_id = v.item, bay = v.bay, level = v.level
         FROM unnest($1::uuid[], $2::uuid[], $3::int[], $4::int[]) AS v(id, item, bay, level) WHERE l.id = v.id`,
      [p.map((r) => r.id), p.map((r) => r.item), p.map((r) => r.bay), p.map((r) => r.level)]);
  }
}

const SHELF = (s: string) => (s === "F" ? 1 : s.charCodeAt(0) - 64);
const DEFAULT_CAP: Record<string, number> = { "pick-bin": 120, pallet: 480, bulk: 1600, cold: 240, staging: 24, dock: 1 };

/**
 * The demo company's locations are named SITE-ZONE-AISLE-RACK-SHELF-BIN (plus docks, staging and bulk lanes).
 * This reads those names and draws the plan they describe, so the demo opens on a real-looking floor plan.
 * Does nothing for a site that already has a plan.
 */
export async function buildDemoLayout(tx: Tx, tenantId: string, site: { id: string; code: string }): Promise<boolean> {
  if ((await tx.query("SELECT 1 FROM site_layouts WHERE site_id = $1", [site.id])).rowCount) return false;
  const locs = (await tx.query("SELECT id, code, type FROM locations WHERE site_id = $1 AND layout_item_id IS NULL", [site.id])).rows as { id: string; code: string; type: RackType }[];
  type Slot = { id: string; bay: number; level: number };
  const groups = new Map<string, { zone: string; spec: RackSpec; slots: Slot[] }>();
  const add = (key: string, zone: string, type: RackType, label: string, prefix: string, slot: Slot) => {
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { zone, spec: { prefix, label, bays: 0, levels: 1, type, capacity: DEFAULT_CAP[type] ?? 0 }, slots: [] }));
    g.slots.push(slot);
    g.spec.bays = Math.max(g.spec.bays, slot.bay);
    g.spec.levels = Math.max(g.spec.levels, slot.level);
  };
  for (const l of locs) {
    let m: RegExpExecArray | null;
    if ((m = /^[A-Z]+-([A-Z])-(\d\d)-(\d\d)-([A-F])-\d\d$/.exec(l.code))) add(`${m[1]}-${m[2]}`, m[1], l.type, `${m[1]}${m[2]}`, `${m[1]}${m[2]}`, { id: l.id, bay: Number(m[3]), level: SHELF(m[4]) });
    else if ((m = /^[A-Z]+-([A-Z])-LANE-(\d\d)$/.exec(l.code))) add(`${m[1]}-LANE`, m[1], "bulk", "Floor lanes", `${m[1]}L`, { id: l.id, bay: Number(m[2]), level: 1 });
    else if ((m = /^[A-Z]+-([A-Z])-STG-(\d\d)$/.exec(l.code))) add(`${m[1]}-STG`, m[1], "staging", m[1] === "R" ? "Receiving bays" : "Shipping bays", `${m[1]}S`, { id: l.id, bay: Number(m[2]), level: 1 });
    else if ((m = /^[A-Z]+-DOCK-(\d\d)$/.exec(l.code))) add("DOCK", "DK", "dock", "Dock doors", "DK", { id: l.id, bay: Number(m[1]), level: 1 });
  }
  if (!groups.size) return false;

  const names = new Map((LAYOUTS[site.code as keyof typeof LAYOUTS] ?? []).map((z) => [z.code, z]));
  const order = ["DK", "R", "S", "A", "B", "C", "D"];
  const zoneCodes = [...new Set([...groups.values()].map((g) => g.zone))].sort((a, b) => (order.indexOf(a) + 100) % 100 - (order.indexOf(b) + 100) % 100);
  const zones: ZoneSpec[] = zoneCodes.map((code) => {
    const gs = [...groups.values()].filter((g) => g.zone === code).sort((a, b) => a.spec.prefix.localeCompare(b.spec.prefix));
    const known = names.get(code);
    return { code, name: known?.name ?? `Zone ${code}`, type: gs[0].spec.type, temperature: known?.temperature, racks: gs.map((g) => g.spec) };
  });
  const margin = 3;
  const arranged = arrange(zones, { x: margin, y: margin }, 70);
  const width = Math.max(20, Math.ceil(arranged.width + margin * 2)), height = Math.max(20, Math.ceil(arranged.height + margin * 2));
  const items = [...outerWalls(width, height), ...arranged.items];
  await tx.query("INSERT INTO site_layouts(site_id, tenant_id, width_m, height_m) VALUES ($1,$2,$3,$4)", [site.id, tenantId, width, height]);
  await tx.query(
    `INSERT INTO layout_items(id, tenant_id, site_id, kind, x, y, w, h, label, props)
     SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::numeric[], $6::numeric[], $7::numeric[], $8::numeric[], $9::text[], $10::jsonb[])`,
    [items.map((i) => i.id), items.map(() => tenantId), items.map(() => site.id), items.map((i) => i.kind), items.map((i) => i.x), items.map((i) => i.y), items.map((i) => i.w), items.map((i) => i.h), items.map((i) => i.label), items.map((i) => JSON.stringify(i.props))]);
  await place(tx, [...groups.values()].flatMap((g) => g.slots.map((s) => ({ id: s.id, item: arranged.rackIds.get(g.spec.prefix)!, bay: s.bay, level: s.level }))));
  return true;
}

/** Draw the plan for every site of a company that has none yet (new demo companies, and ones created before plans existed). */
export async function buildDemoLayouts(db: Db, tenantId: string): Promise<number> {
  const sites = (await db.query("SELECT id, code FROM sites WHERE tenant_id = $1 ORDER BY code", [tenantId])).rows as { id: string; code: string }[];
  let n = 0;
  for (const s of sites) if (await withTx(db, (tx) => buildDemoLayout(tx, tenantId, s))) n++;
  return n;
}

/**
 * Add zones to a site's plan below what is already drawn, growing the canvas and redrawing the outer walls.
 * Returns the id of each rack, by its code, so the caller can place locations in it. Creates the plan if the site has none.
 */
export async function appendPlan(tx: Tx, tenantId: string, siteId: string, zones: ZoneSpec[]): Promise<Map<string, string>> {
  const cur = (await tx.query("SELECT width_m, height_m, revision FROM site_layouts WHERE site_id = $1 FOR UPDATE", [siteId])).rows[0];
  const items = (await tx.query("SELECT y, h FROM layout_items WHERE site_id = $1 AND kind <> 'wall'", [siteId])).rows as { y: number; h: number }[];
  const margin = 3;
  const startY = items.length ? Math.max(...items.map((i) => i.y + i.h)) + 4 : margin;
  const width = cur ? Number(cur.width_m) : 70;
  const arranged = arrange(zones, { x: margin, y: startY }, Math.max(width - margin * 2, 40));
  const newW = Math.max(width, Math.ceil(arranged.width + margin * 2)), newH = Math.ceil(startY + arranged.height + margin);
  const fresh = [...outerWalls(newW, newH), ...arranged.items];
  await tx.query("DELETE FROM layout_items WHERE site_id = $1 AND kind = 'wall'", [siteId]);
  await tx.query(
    `INSERT INTO layout_items(id, tenant_id, site_id, kind, x, y, w, h, label, props)
     SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::numeric[], $6::numeric[], $7::numeric[], $8::numeric[], $9::text[], $10::jsonb[])`,
    [fresh.map((i) => i.id), fresh.map(() => tenantId), fresh.map(() => siteId), fresh.map((i) => i.kind), fresh.map((i) => i.x), fresh.map((i) => i.y), fresh.map((i) => i.w), fresh.map((i) => i.h), fresh.map((i) => i.label), fresh.map((i) => JSON.stringify(i.props))]);
  if (cur) await tx.query("UPDATE site_layouts SET width_m = $2, height_m = $3, revision = revision + 1, updated_at = now() WHERE site_id = $1", [siteId, newW, newH]);
  else await tx.query("INSERT INTO site_layouts(site_id, tenant_id, width_m, height_m) VALUES ($1,$2,$3,$4)", [siteId, tenantId, newW, newH]);
  return arranged.rackIds;
}
