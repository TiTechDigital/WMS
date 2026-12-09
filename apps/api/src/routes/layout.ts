import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const TYPES = ["pick-bin", "pallet", "bulk", "cold", "staging", "dock"] as const;
const pad2 = (n: number) => String(n).padStart(2, "0");

const RackProps = z.object({
  prefix: z.string().regex(/^[A-Z0-9]{1,8}$/, "Use 1-8 capital letters or digits."),
  bays: z.number().int().min(1).max(80),
  levels: z.number().int().min(1).max(12),
  type: z.enum(TYPES),
  capacity: z.number().int().min(0).max(1_000_000),
  /** Weight and volume one location of this rack can take. 0 means no limit. */
  maxWeightKg: z.number().min(0).max(1_000_000).optional(), volumeM3: z.number().min(0).max(10_000).optional(),
  zone: z.string().max(8).optional(),
}).strict().refine((p) => p.bays * p.levels <= 800, "A rack can have at most 800 locations.");
const ZoneProps = z.object({
  code: z.string().regex(/^[A-Z0-9]{1,6}$/, "Use 1-6 capital letters or digits."),
  type: z.enum(TYPES),
  temperature: z.string().max(20).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
}).strict();
const LabelProps = z.object({ size: z.number().min(0.5).max(20).optional() }).strict();
const NoProps = z.object({}).strict();
const DoorProps = z.object({ type: z.enum(["dock", "gate", "exit"]).optional() }).strict();

const MAX_ITEMS = 8000;
const MAX_SLOTS_PER_CALL = 60_000;
const BG_TYPES = ["image/png", "image/jpeg", "image/webp"];
const BG_MAX_BYTES = 5 * 1024 * 1024;
const Item = z.object({
  id: Id,
  kind: z.enum(["zone", "rack", "wall", "label", "door", "column"]),
  x: z.number().finite().min(0).max(1000),
  y: z.number().finite().min(0).max(1000),
  w: z.number().finite().min(0.1).max(1000),
  h: z.number().finite().min(0.1).max(1000),
  label: z.string().trim().max(60).default(""),
  props: z.record(z.string(), z.unknown()).default({}),
});
const Save = z.object({
  revision: z.number().int().min(0),
  widthM: z.number().finite().min(5).max(1000),
  heightM: z.number().finite().min(5).max(1000),
  gridM: z.number().finite().min(0.1).max(5),
  items: z.array(Item).max(MAX_ITEMS),
  /** Where the background picture sits. Ignored when there is no picture. */
  background: z.object({ x: z.number().finite().min(-1000).max(2000), y: z.number().finite().min(-1000).max(2000), w: z.number().finite().min(1).max(3000), h: z.number().finite().min(1).max(3000), opacity: z.number().min(0.05).max(1) }).optional(),
});

type ItemIn = z.infer<typeof Item>;
function parseProps(i: ItemIn): Record<string, unknown> {
  const schema = i.kind === "rack" ? RackProps : i.kind === "zone" ? ZoneProps : i.kind === "label" ? LabelProps : i.kind === "door" ? DoorProps : NoProps;
  const r = schema.safeParse(i.props);
  if (!r.success) throw new HttpError(422, "invalid_item", `${i.kind} "${i.label || i.id.slice(0, 8)}": ${r.error.issues[0]?.message ?? "invalid"}`);
  return r.data as Record<string, unknown>;
}

const itemRow = (r: Record<string, unknown>) => ({ id: r.id, kind: r.kind, x: r.x, y: r.y, w: r.w, h: r.h, label: r.label, props: r.props });

export function layoutRoutes(app: FastifyInstance, db: Db) {
  /** The drawing and where every placed location sits. Everyone who can see the site can see its plan. */
  app.get("/sites/:siteId/layout", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const layout = (await db.query("SELECT width_m, height_m, grid_m, revision, (bg_data IS NOT NULL) AS has_bg, bg_version, bg_x, bg_y, bg_w, bg_h, bg_opacity FROM site_layouts WHERE site_id = $1 AND tenant_id = $2", [siteId, u.tenantId])).rows[0];
    const items = (await db.query("SELECT id, kind, x, y, w, h, label, props FROM layout_items WHERE site_id = $1 AND tenant_id = $2 ORDER BY CASE kind WHEN 'zone' THEN 0 WHEN 'wall' THEN 1 WHEN 'column' THEN 2 WHEN 'rack' THEN 3 WHEN 'door' THEN 4 ELSE 5 END, label, id", [siteId, u.tenantId])).rows;
    const placements = (await db.query("SELECT id AS \"locationId\", layout_item_id AS \"itemId\", bay, level FROM locations WHERE site_id = $1 AND tenant_id = $2 AND layout_item_id IS NOT NULL", [siteId, u.tenantId])).rows;
    return {
      layout: layout ? { widthM: layout.width_m, heightM: layout.height_m, gridM: layout.grid_m, revision: layout.revision } : { widthM: 60, heightM: 40, gridM: 0.5, revision: 0 },
      background: layout?.has_bg ? { x: Number(layout.bg_x), y: Number(layout.bg_y), w: Number(layout.bg_w), h: Number(layout.bg_h), opacity: Number(layout.bg_opacity), version: layout.bg_version } : null,
      items: items.map(itemRow),
      placements,
    };
  });

  /** Save the whole drawing. Refused if someone saved a newer one meanwhile. */
  app.put("/sites/:siteId/layout", { bodyLimit: 16 * 1024 * 1024 }, async (req) => {
    const u = requirePermission(req, "layout.edit");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = Save.parse(req.body);

    // Check every item before touching anything.
    const ids = new Set<string>(); const prefixes = new Set<string>(); const zoneCodes = new Set<string>();
    const props = new Map<string, Record<string, unknown>>();
    for (const i of b.items) {
      if (ids.has(i.id)) throw new HttpError(422, "duplicate_item", "The same item appears twice.");
      ids.add(i.id);
      if (i.x + i.w > b.widthM + 0.01 || i.y + i.h > b.heightM + 0.01) throw new HttpError(422, "out_of_bounds", `${i.kind} "${i.label || i.id.slice(0, 8)}" sticks out of the plan. Enlarge the plan or move it.`);
      const p = parseProps(i);
      props.set(i.id, p);
      if (i.kind === "rack") { const px = p.prefix as string; if (prefixes.has(px)) throw new HttpError(422, "duplicate_prefix", `Two racks use the code ${px}. Each rack needs its own.`); prefixes.add(px); }
      if (i.kind === "zone") { const c = p.code as string; if (zoneCodes.has(c)) throw new HttpError(422, "duplicate_zone", `Two zones use the code ${c}.`); zoneCodes.add(c); }
    }

    return withTx(db, async (tx) => {
      await tx.query("INSERT INTO site_layouts(site_id, tenant_id, width_m, height_m, grid_m, revision) VALUES ($1,$2,$3,$4,$5,0) ON CONFLICT (site_id) DO NOTHING", [siteId, u.tenantId, b.widthM, b.heightM, b.gridM]);
      const cur = (await tx.query("SELECT revision FROM site_layouts WHERE site_id = $1 AND tenant_id = $2 FOR UPDATE", [siteId, u.tenantId])).rows[0];
      if (!cur) throw notFound("Site");
      if (cur.revision !== b.revision) throw conflict("layout_changed", "Someone else changed the plan while you were editing. Reload it, then make your changes again.");

      // A rack code is the start of every location code in it, so a code that other racks of the site used before must not be reused by a different rack.
      const existing = (await tx.query("SELECT id FROM layout_items WHERE site_id = $1 AND tenant_id = $2", [siteId, u.tenantId])).rows.map((r) => r.id as string);
      const gone = existing.filter((id) => !ids.has(id));
      let unplaced = 0;
      if (gone.length) {
        // Take their locations off the plan first (the locations themselves stay).
        unplaced += (await tx.query("UPDATE locations SET layout_item_id = NULL, bay = NULL, level = NULL WHERE site_id = $1 AND layout_item_id = ANY($2::uuid[])", [siteId, gone])).rowCount ?? 0;
        await tx.query("DELETE FROM layout_items WHERE site_id = $1 AND tenant_id = $2 AND id = ANY($3::uuid[])", [siteId, u.tenantId, gone]);
      }

      if (b.items.length) {
        const r = await tx.query(
          `INSERT INTO layout_items(id, tenant_id, site_id, kind, x, y, w, h, label, props)
           SELECT * FROM unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::numeric[], $6::numeric[], $7::numeric[], $8::numeric[], $9::text[], $10::jsonb[])
           ON CONFLICT (id) DO UPDATE SET kind = EXCLUDED.kind, x = EXCLUDED.x, y = EXCLUDED.y, w = EXCLUDED.w, h = EXCLUDED.h, label = EXCLUDED.label, props = EXCLUDED.props
             WHERE layout_items.tenant_id = EXCLUDED.tenant_id AND layout_items.site_id = EXCLUDED.site_id`,
          [b.items.map((i) => i.id), b.items.map(() => u.tenantId), b.items.map(() => siteId), b.items.map((i) => i.kind), b.items.map((i) => i.x), b.items.map((i) => i.y), b.items.map((i) => i.w), b.items.map((i) => i.h), b.items.map((i) => i.label), b.items.map((i) => JSON.stringify(props.get(i.id)))]).catch((error: { code?: string }) => {
          if (error.code === "42501" || error.code === "23505") throw conflict("item_conflict", "One of the items already belongs to another plan.");
          throw error;
        });
        if (r.rowCount !== b.items.length) throw conflict("item_conflict", "One of the items already belongs to another plan.");
      }

      // Locations that no longer fit their rack (it shrank, or it is no longer a rack) go back to "not on the plan"; the locations themselves stay.
      const un = await tx.query(
        `UPDATE locations l SET layout_item_id = NULL, bay = NULL, level = NULL
           FROM layout_items i WHERE l.layout_item_id = i.id AND l.site_id = $1
            AND (i.kind <> 'rack' OR l.bay > (i.props->>'bays')::int OR l.level > (i.props->>'levels')::int)`, [siteId]);
      unplaced += un.rowCount ?? 0;
      // The weight and volume a rack allows apply to all its locations, including ones made earlier.
      await tx.query("UPDATE locations l SET max_weight_kg = coalesce((i.props->>'maxWeightKg')::numeric, 0), volume_m3 = coalesce((i.props->>'volumeM3')::numeric, 0) FROM layout_items i WHERE l.layout_item_id = i.id AND l.site_id = $1 AND i.kind = 'rack' AND (l.max_weight_kg IS DISTINCT FROM coalesce((i.props->>'maxWeightKg')::numeric, 0) OR l.volume_m3 IS DISTINCT FROM coalesce((i.props->>'volumeM3')::numeric, 0))", [siteId]);
      if (b.background) await tx.query("UPDATE site_layouts SET bg_x = $3, bg_y = $4, bg_w = $5, bg_h = $6, bg_opacity = $7 WHERE site_id = $1 AND tenant_id = $2 AND bg_data IS NOT NULL", [siteId, u.tenantId, b.background.x, b.background.y, b.background.w, b.background.h, b.background.opacity]);
      const revision = cur.revision + 1;
      await tx.query("UPDATE site_layouts SET width_m = $3, height_m = $4, grid_m = $5, revision = $6, updated_by = $7, updated_at = now() WHERE site_id = $1 AND tenant_id = $2", [siteId, u.tenantId, b.widthM, b.heightM, b.gridM, revision, u.id]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "layout.saved", entity: siteId, details: { items: b.items.length, removed: gone.length, unplaced } });
      return { revision, unplaced };
    });
  });

  /**
   * Create the locations of a rack: one per bay and level, named PREFIX-BAY-LEVEL (for example A01-03-02).
   * A location that already has that name and is not on the plan is placed instead of duplicated. Existing ones are left alone.
   */
  async function generateFor(tx: Tx, u: { tenantId: string }, siteId: string, itemId: string) {
    const rack = (await tx.query("SELECT id, kind, props FROM layout_items WHERE id = $1 AND site_id = $2 AND tenant_id = $3 FOR UPDATE", [itemId, siteId, u.tenantId])).rows[0];
    if (!rack || rack.kind !== "rack") throw notFound("Rack");
    const p = RackProps.parse(rack.props);
    const placed = new Set((await tx.query("SELECT bay, level FROM locations WHERE layout_item_id = $1", [itemId])).rows.map((r) => `${r.bay}|${r.level}`));
    const wanted: { code: string; bay: number; level: number }[] = [];
    for (let bay = 1; bay <= p.bays; bay++) for (let level = 1; level <= p.levels; level++) if (!placed.has(`${bay}|${level}`)) wanted.push({ code: `${p.prefix}-${pad2(bay)}-${pad2(level)}`, bay, level });
    if (!wanted.length) return { prefix: p.prefix, created: 0, adopted: 0, alreadyThere: placed.size };

    const byCode = new Map((await tx.query("SELECT id, code, layout_item_id FROM locations WHERE site_id = $1 AND tenant_id = $2 AND code = ANY($3::text[])", [siteId, u.tenantId, wanted.map((w) => w.code)])).rows.map((r) => [r.code as string, r]));
    const adopt = wanted.filter((w) => byCode.has(w.code) && !byCode.get(w.code)!.layout_item_id);
    const clash = wanted.filter((w) => byCode.get(w.code)?.layout_item_id);
    if (clash.length) throw conflict("code_in_use", `Location ${clash[0].code} is already placed in another rack. Give this rack a different code.`);
    const fresh = wanted.filter((w) => !byCode.has(w.code));
    if (adopt.length) await tx.query(
      `UPDATE locations l SET layout_item_id = $1, bay = v.bay, level = v.level FROM unnest($2::text[], $3::int[], $4::int[]) AS v(code, bay, level) WHERE l.site_id = $5 AND l.tenant_id = $6 AND l.code = v.code`,
      [itemId, adopt.map((a) => a.code), adopt.map((a) => a.bay), adopt.map((a) => a.level), siteId, u.tenantId]);
    if (fresh.length) await tx.query(
      `INSERT INTO locations(tenant_id, site_id, code, type, capacity, layout_item_id, bay, level, max_weight_kg, volume_m3)
       SELECT $1, $2, v.code, $3, $4, $5, v.bay, v.level, $9, $10 FROM unnest($6::text[], $7::int[], $8::int[]) AS v(code, bay, level)`,
      [u.tenantId, siteId, p.type, p.capacity, itemId, fresh.map((f) => f.code), fresh.map((f) => f.bay), fresh.map((f) => f.level), p.maxWeightKg ?? 0, p.volumeM3 ?? 0]);
    return { prefix: p.prefix, created: fresh.length, adopted: adopt.length, alreadyThere: placed.size };
  }

  app.post("/sites/:siteId/layout/racks/:itemId/locations", async (req) => {
    const u = requirePermission(req, "layout.edit");
    const { siteId, itemId } = z.object({ siteId: Id, itemId: Id }).parse(req.params);
    requireSite(u, siteId);
    return withTx(db, async (tx) => {
      const r = await generateFor(tx, u, siteId, itemId);
      if (r.created + r.adopted) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "layout.locations_generated", entity: r.prefix, details: { created: r.created, adopted: r.adopted } });
      return { created: r.created, adopted: r.adopted, alreadyThere: r.alreadyThere };
    });
  });

  /** The same for many racks at once (a whole zone or a repeated row of racks). All or nothing. */
  app.post("/sites/:siteId/layout/generate-locations", async (req) => {
    const u = requirePermission(req, "layout.edit");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ itemIds: z.array(Id).min(1).max(2000) }).parse(req.body);
    const ids = [...new Set(b.itemIds)];
    return withTx(db, async (tx) => {
      const racks = (await tx.query("SELECT id, props FROM layout_items WHERE id = ANY($1::uuid[]) AND site_id = $2 AND tenant_id = $3 AND kind = 'rack'", [ids, siteId, u.tenantId])).rows;
      if (racks.length !== ids.length) throw notFound("Rack");
      const slots = racks.reduce((n, r) => n + (r.props.bays as number) * (r.props.levels as number), 0);
      if (slots > MAX_SLOTS_PER_CALL) throw new HttpError(422, "too_many", `That would create up to ${slots.toLocaleString("en-US")} locations at once. Do it in parts of at most ${MAX_SLOTS_PER_CALL.toLocaleString("en-US")}.`);
      let created = 0, adopted = 0, racksDone = 0;
      for (const id of ids) { const r = await generateFor(tx, u, siteId, id); created += r.created; adopted += r.adopted; if (r.created + r.adopted) racksDone++; }
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "layout.locations_generated", entity: `${racksDone} racks`, details: { created, adopted, racks: racksDone } });
      return { created, adopted, racks: racksDone };
    });
  });

  /* ── Background picture (a plan of the building to draw over) ── */

  app.put("/sites/:siteId/layout/background", { bodyLimit: 8 * 1024 * 1024 }, async (req) => {
    const u = requirePermission(req, "layout.edit");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ mime: z.enum(BG_TYPES as [string, ...string[]]), data: z.string().min(1), aspect: z.number().min(0.05).max(20) }).parse(req.body);
    const bytes = Buffer.from(b.data, "base64");
    if (bytes.length === 0 || bytes.length > BG_MAX_BYTES) throw new HttpError(413, "image_too_big", "The picture must be at most 5 MB. Export it smaller, or as JPEG.");
    // Check the bytes really are the kind of image claimed: a renamed file is not served back as an image.
    const magic = b.mime === "image/png" ? bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) : b.mime === "image/jpeg" ? bytes[0] === 0xff && bytes[1] === 0xd8 : bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
    if (!magic) throw new HttpError(422, "bad_image", "That file is not a valid picture of the type it claims to be.");
    return withTx(db, async (tx) => {
      const cur = (await tx.query("SELECT width_m, height_m FROM site_layouts WHERE site_id = $1 AND tenant_id = $2 FOR UPDATE", [siteId, u.tenantId])).rows[0];
      if (!cur) throw new HttpError(409, "no_plan", "Save the plan once before adding a background picture.");
      // Start fitted to the width of the plan, keeping the picture's proportions.
      const w = Number(cur.width_m), h = Math.round((w / b.aspect) * 100) / 100;
      await tx.query("UPDATE site_layouts SET bg_mime = $3, bg_data = $4, bg_version = bg_version + 1, bg_x = 0, bg_y = 0, bg_w = $5, bg_h = $6, bg_opacity = 0.5 WHERE site_id = $1 AND tenant_id = $2", [siteId, u.tenantId, b.mime, bytes, w, h]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "layout.background_set", entity: siteId, details: { bytes: bytes.length } });
      return { ok: true };
    });
  });

  app.delete("/sites/:siteId/layout/background", async (req) => {
    const u = requirePermission(req, "layout.edit");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    await db.query("UPDATE site_layouts SET bg_mime = NULL, bg_data = NULL, bg_version = bg_version + 1 WHERE site_id = $1 AND tenant_id = $2", [siteId, u.tenantId]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "layout.background_removed", entity: siteId });
    return { ok: true };
  });

  app.get("/sites/:siteId/layout/background", async (req, reply) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const r = (await db.query("SELECT bg_mime, bg_data FROM site_layouts WHERE site_id = $1 AND tenant_id = $2 AND bg_data IS NOT NULL", [siteId, u.tenantId])).rows[0];
    if (!r) throw notFound("Background picture");
    // The address carries the version (?v=), so a changed picture is fetched again and an unchanged one is not.
    return reply.header("content-type", r.bg_mime).header("cache-control", "private, max-age=86400").header("x-content-type-options", "nosniff").send(r.bg_data);
  });

  /** How much stock left each location lately: the "hot" parts of the warehouse. */
  app.get("/sites/:siteId/layout/activity", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { days } = z.object({ days: z.coerce.number().int().min(1).max(365).default(30) }).parse(req.query);
    const rows = (await db.query(
      `SELECT location_id AS "locationId", sum(-delta)::int AS units, count(*)::int AS lines
         FROM ledger WHERE site_id = $1 AND tenant_id = $2 AND delta < 0 AND reason IN ('Shipment','Pick line','Pick task') AND created_at > now() - make_interval(days => $3)
        GROUP BY location_id`, [siteId, u.tenantId, days])).rows;
    return { days, locations: rows };
  });

  /** Put one location into a slot of a rack, move it, or take it off the plan (itemId null). */
  app.post("/sites/:siteId/layout/placements", async (req) => {
    const u = requirePermission(req, "layout.edit");
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ locationId: Id, itemId: Id.nullable(), bay: z.number().int().min(1).optional(), level: z.number().int().min(1).optional() }).parse(req.body);
    return withTx(db, async (tx) => {
      const loc = (await tx.query("SELECT id FROM locations WHERE id = $1 AND site_id = $2 AND tenant_id = $3 FOR UPDATE", [b.locationId, siteId, u.tenantId])).rows[0];
      if (!loc) throw notFound("Location");
      if (b.itemId === null) {
        await tx.query("UPDATE locations SET layout_item_id = NULL, bay = NULL, level = NULL WHERE id = $1", [b.locationId]);
        return { ok: true };
      }
      const rack = (await tx.query("SELECT props FROM layout_items WHERE id = $1 AND site_id = $2 AND tenant_id = $3 AND kind = 'rack'", [b.itemId, siteId, u.tenantId])).rows[0];
      if (!rack) throw notFound("Rack");
      const p = RackProps.parse(rack.props);
      if (!b.bay || !b.level || b.bay > p.bays || b.level > p.levels) throw new HttpError(422, "out_of_rack", `Choose a bay from 1 to ${p.bays} and a level from 1 to ${p.levels}.`);
      const taken = (await tx.query("SELECT code FROM locations WHERE layout_item_id = $1 AND bay = $2 AND level = $3 AND id <> $4", [b.itemId, b.bay, b.level, b.locationId])).rows[0];
      if (taken) throw conflict("slot_taken", `That slot already holds ${taken.code}.`);
      await tx.query("UPDATE locations SET layout_item_id = $2, bay = $3, level = $4 WHERE id = $1", [b.locationId, b.itemId, b.bay, b.level]);
      return { ok: true };
    });
  });
}
