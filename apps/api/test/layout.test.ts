import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { seedDemo } from "../src/seed.js";
import { arrange } from "../src/services/plan.js";
import { login, PASSWORD, seedWorld, useApp } from "./helpers.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Manager" | "Admin") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const get = async (cookie: string, sid = ctx.world.siteId) => (await ctx.app.inject({ method: "GET", url: `/sites/${sid}/layout`, headers: { cookie } })).json();
const put = (cookie: string, body: unknown, sid = ctx.world.siteId) => ctx.app.inject({ method: "PUT", url: `/sites/${sid}/layout`, headers: { cookie }, payload: body as object });
const rack = (over: Record<string, unknown> = {}, props: Record<string, unknown> = {}) => ({ id: randomUUID(), kind: "rack", x: 2, y: 2, w: 10.8, h: 1.2, label: "Rack A", props: { prefix: "A01", bays: 4, levels: 3, type: "pallet", capacity: 480, ...props }, ...over });
const save = (cookie: string, items: unknown[], rev = 0, extra: Record<string, unknown> = {}) => put(cookie, { revision: rev, widthM: 40, heightM: 30, gridM: 0.5, items, ...extra });

describe("floor plan", () => {
  it("starts empty, and anyone who can see the site can read it", async () => {
    const r = await get(await as("Viewer"));
    expect(r.items).toEqual([]);
    expect(r.layout.revision).toBe(0);
  });

  it("is saved by a manager, not by an operator", async () => {
    expect((await save(await as("Operator"), [rack()])).statusCode).toBe(403);
    expect((await save(await as("Viewer"), [rack()])).statusCode).toBe(403);
    const ok = await save(await as("Manager"), [rack()]);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().revision).toBe(1);
    const back = await get(await as("Viewer"));
    expect(back.items).toHaveLength(1);
    expect(back.items[0].props).toMatchObject({ prefix: "A01", bays: 4, levels: 3 });
    expect(back.layout).toMatchObject({ widthM: 40, heightM: 30, revision: 1 });
  });

  it("refuses a save based on an old version", async () => {
    const mgr = await as("Manager");
    await save(mgr, [rack()]);
    const stale = await save(mgr, [rack({}, { prefix: "B01" })], 0);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toBe("layout_changed");
    expect((await get(mgr)).items[0].props.prefix).toBe("A01");
  });

  it("checks what is drawn", async () => {
    const mgr = await as("Manager");
    expect((await save(mgr, [rack({ x: 35 })])).json().error).toBe("out_of_bounds");
    expect((await save(mgr, [rack(), rack({}, {})])).json().error).toBe("duplicate_prefix");
    expect((await save(mgr, [rack({}, { prefix: "lower" })])).json().error).toBe("invalid_item");
    expect((await save(mgr, [rack({}, { bays: 0 })])).statusCode).toBe(422);
    expect((await save(mgr, [rack({}, { bays: 80, levels: 12 })])).json().error).toBe("invalid_item");
    expect((await save(mgr, [rack({}, { surprise: 1 })])).json().error).toBe("invalid_item");
    const z = { kind: "zone", x: 1, y: 1, w: 5, h: 5, label: "Z", props: { code: "A", type: "pallet" } };
    expect((await save(mgr, [{ ...z, id: randomUUID() }, { ...z, id: randomUUID() }])).json().error).toBe("duplicate_zone");
    const dup = rack();
    expect((await save(mgr, [dup, dup])).json().error).toBe("duplicate_item");
    expect((await get(mgr)).layout.revision).toBe(0);
  });

  it("creates the locations of a rack, once", async () => {
    const mgr = await as("Manager");
    const r = rack();
    await save(mgr, [r]);
    const gen = () => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/layout/racks/${r.id}/locations`, headers: { cookie: mgr } });
    expect((await gen()).json()).toEqual({ created: 12, adopted: 0, alreadyThere: 0 });
    expect((await gen()).json()).toEqual({ created: 0, adopted: 0, alreadyThere: 12 });
    const locs = (await ctx.db.query("SELECT code, type, capacity, bay, level FROM locations WHERE layout_item_id = $1 ORDER BY bay, level", [r.id])).rows;
    expect(locs).toHaveLength(12);
    expect(locs[0]).toEqual({ code: "A01-01-01", type: "pallet", capacity: 480, bay: 1, level: 1 });
    expect(locs[11].code).toBe("A01-04-03");
    expect((await get(mgr)).placements).toHaveLength(12);
  });

  it("places a location that already exists under that name instead of duplicating it", async () => {
    const mgr = await as("Manager");
    await ctx.db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,'A01-02-01','pick-bin')", [ctx.world.tenantId, ctx.world.siteId]);
    const r = rack();
    await save(mgr, [r]);
    const res = (await ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/layout/racks/${r.id}/locations`, headers: { cookie: mgr } })).json();
    expect(res).toMatchObject({ created: 11, adopted: 1 });
    expect(Number((await ctx.db.query("SELECT count(*) AS n FROM locations WHERE code = 'A01-02-01'")).rows[0].n)).toBe(1);
  });

  it("will not take a name that another rack already holds", async () => {
    const mgr = await as("Manager");
    const a = rack(), b = rack({ y: 8, label: "Rack B" }, { prefix: "A01" });
    await save(mgr, [a]);
    await ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/layout/racks/${a.id}/locations`, headers: { cookie: mgr } });
    // Renaming the second rack to the same code is only caught when it tries to create its locations; the plan itself refuses duplicates.
    expect((await save(mgr, [a, b], 1)).json().error).toBe("duplicate_prefix");
  });

  it("leaves locations in place, unplaced, when a rack shrinks or is deleted", async () => {
    const mgr = await as("Manager");
    const r = rack();
    await save(mgr, [r]);
    await ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/layout/racks/${r.id}/locations`, headers: { cookie: mgr } });
    const shrunk = await save(mgr, [{ ...r, props: { ...r.props, bays: 2, levels: 3 } }], 1);
    expect(shrunk.json()).toMatchObject({ revision: 2, unplaced: 6 });
    expect((await get(mgr)).placements).toHaveLength(6);
    expect(Number((await ctx.db.query("SELECT count(*) AS n FROM locations WHERE code LIKE 'A01-%'")).rows[0].n)).toBe(12);
    const gone = await save(mgr, [], 2);
    expect(gone.statusCode).toBe(200);
    expect((await get(mgr)).placements).toEqual([]);
    expect(Number((await ctx.db.query("SELECT count(*) AS n FROM locations WHERE code LIKE 'A01-%'")).rows[0].n)).toBe(12);
  });

  it("moves one location into a slot, and refuses a slot that is taken or does not exist", async () => {
    const mgr = await as("Manager");
    const r = rack();
    await save(mgr, [r]);
    const place = (locationId: string, bay?: number, level?: number, itemId: string | null = r.id) =>
      ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/layout/placements`, headers: { cookie: mgr }, payload: { locationId, itemId, bay, level } });
    expect((await place(ctx.world.locationId, 1, 1)).statusCode).toBe(200);
    expect((await place(ctx.world.location2Id, 1, 1)).json().error).toBe("slot_taken");
    expect((await place(ctx.world.location2Id, 9, 1)).json().error).toBe("out_of_rack");
    expect((await place(ctx.world.location2Id, 4, 3)).statusCode).toBe(200);
    expect((await get(mgr)).placements).toHaveLength(2);
    expect((await place(ctx.world.locationId, undefined, undefined, null)).statusCode).toBe(200);
    expect((await get(mgr)).placements).toHaveLength(1);
  });

  it("keeps companies apart", async () => {
    const other = await seedWorld(ctx.db, "other");
    const theirs = (await login(ctx.app, other.users.Manager.email, "other", PASSWORD)).cookie;
    const mine = await as("Manager");
    const r = rack();
    await save(mine, [r]);
    expect((await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/layout`, headers: { cookie: theirs } })).statusCode).toBe(404);
    expect((await save(theirs, [rack({ id: r.id })], 0, {}).then(() => put(theirs, { revision: 0, widthM: 40, heightM: 30, gridM: 0.5, items: [rack({ id: r.id })] }, other.siteId))).statusCode).toBe(409);
    expect((await get(mine)).items[0].id).toBe(r.id);
  });
});

describe("floor plan drawn from the demo company", () => {
  it("places every demo location on a plan that fits", async () => {
    await ctx.db.query("BEGIN; SET LOCAL app.allow_truncate = \'on\'; TRUNCATE tenants, audit_log RESTART IDENTITY CASCADE; COMMIT");
    await seedDemo(ctx.db, { password: "a long demo password" });
    const unplaced = (await ctx.db.query("SELECT code FROM locations WHERE layout_item_id IS NULL")).rows;
    expect(unplaced).toEqual([]);
    const sites = (await ctx.db.query("SELECT id FROM sites")).rows;
    expect(sites).toHaveLength(3);
    for (const s of sites) {
      const { rows: items } = await ctx.db.query("SELECT i.*, l.width_m, l.height_m FROM layout_items i JOIN site_layouts l ON l.site_id = i.site_id WHERE i.site_id = $1", [s.id]);
      expect(items.filter((i) => i.kind === "rack").length).toBeGreaterThan(5);
      expect(items.every((i) => i.x + i.w <= i.width_m + 0.01 && i.y + i.h <= i.height_m + 0.01)).toBe(true);
      // Racks never overlap each other.
      const racks = items.filter((i) => i.kind === "rack");
      for (let a = 0; a < racks.length; a++) for (let b = a + 1; b < racks.length; b++) {
        const A = racks[a], B = racks[b];
        expect(A.x < B.x + B.w && B.x < A.x + A.w && A.y < B.y + B.h && B.y < A.y + A.h, `${A.label} overlaps ${B.label}`).toBe(false);
      }
      // Every placed location is inside its rack's bays and levels.
      const bad = await ctx.db.query("SELECT 1 FROM locations l JOIN layout_items i ON i.id = l.layout_item_id WHERE l.site_id = $1 AND (l.bay > (i.props->>'bays')::int OR l.level > (i.props->>'levels')::int)", [s.id]);
      expect(bad.rowCount).toBe(0);
    }
  });
});

describe("arrange", () => {
  it("puts zones side by side, wraps them, and never overlaps", () => {
    const zones = Array.from({ length: 6 }, (_, i) => ({ code: `Z${i}`, name: `Zone ${i}`, type: "pallet" as const, racks: Array.from({ length: 8 }, (_, k) => ({ prefix: `R${i}${k}`, label: `R${i}${k}`, bays: 10, levels: 3, type: "pallet" as const, capacity: 100 })) }));
    const a = arrange(zones, { x: 3, y: 3 }, 70);
    const zs = a.items.filter((i) => i.kind === "zone");
    expect(zs).toHaveLength(6);
    for (let i = 0; i < zs.length; i++) for (let j = i + 1; j < zs.length; j++) expect(zs[i].x < zs[j].x + zs[j].w && zs[j].x < zs[i].x + zs[i].w && zs[i].y < zs[j].y + zs[j].h && zs[j].y < zs[i].y + zs[i].h).toBe(false);
    expect(Math.max(...zs.map((z) => z.x + z.w))).toBeLessThanOrEqual(3 + 70 + 0.1);
    expect(a.rackIds.size).toBe(48);
  });
});

describe("floor plan for big warehouses", () => {
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  const bgPut = (cookie: string, body: object) => ctx.app.inject({ method: "PUT", url: `/sites/${ctx.world.siteId}/layout/background`, headers: { cookie }, payload: body });

  it("draws doors and columns, and takes thousands of racks in one save", async () => {
    const mgr = await as("Manager");
    const door = { id: randomUUID(), kind: "door", x: 1, y: 1, w: 3.6, h: 0.6, label: "Door 1", props: { type: "dock" } };
    const col = { id: randomUUID(), kind: "column", x: 10, y: 10, w: 0.6, h: 0.6, label: "", props: {} };
    expect((await save(mgr, [door, col])).statusCode).toBe(200);
    expect((await get(mgr)).items.map((i: { kind: string }) => i.kind).sort()).toEqual(["column", "door"]);
    expect((await save(mgr, [{ ...door, props: { type: "nonsense" } }], 1)).json().error).toBe("invalid_item");

    const many = Array.from({ length: 5000 }, (_, n) => rack({ x: (n % 100) * 9.5, y: Math.floor(n / 100) * 2, w: 9, h: 1.2, label: `R${n}` }, { prefix: `R${n}`, bays: 3, levels: 2 }));
    const r = await put(mgr, { revision: 1, widthM: 1000, heightM: 200, gridM: 0.5, items: many });
    expect(r.statusCode, r.body.slice(0, 200)).toBe(200);
    expect((await get(mgr)).items).toHaveLength(5000);
  });

  it("creates the locations of many racks at once, all or nothing", async () => {
    const mgr = await as("Manager");
    const racks = ["A01", "A02", "A03"].map((prefix, n) => rack({ y: 2 + n * 3 }, { prefix, bays: 4, levels: 3 }));
    await save(mgr, racks);
    const gen = (itemIds: string[], cookie = mgr) => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}/layout/generate-locations`, headers: { cookie }, payload: { itemIds } });
    expect((await gen(racks.map((r) => r.id), await as("Operator"))).statusCode).toBe(403);
    const r = await gen(racks.map((r) => r.id));
    expect(r.json()).toMatchObject({ created: 36, adopted: 0, racks: 3 });
    expect((await gen(racks.map((r) => r.id))).json()).toMatchObject({ created: 0, racks: 0 });
    // One unknown id and nothing is created.
    const fresh = rack({ y: 20 }, { prefix: "B01" });
    await save(mgr, [...racks, fresh], 1);
    expect((await gen([fresh.id, randomUUID()])).statusCode).toBe(404);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM locations WHERE code LIKE 'B01-%'")).rows[0].n).toBe(0);
    expect((await gen([fresh.id])).json().created).toBe(12);
  });

  it("keeps a background picture, serves it back, and removes it", async () => {
    const mgr = await as("Manager");
    expect((await bgPut(mgr, { mime: "image/png", data: PNG.toString("base64"), aspect: 2 })).statusCode).toBe(409); // no plan saved yet
    await save(mgr, [rack()]);
    expect((await bgPut(await as("Operator"), { mime: "image/png", data: PNG.toString("base64"), aspect: 2 })).statusCode).toBe(403);
    expect((await bgPut(mgr, { mime: "image/png", data: Buffer.from("not an image at all").toString("base64"), aspect: 2 })).statusCode).toBe(422);
    expect((await bgPut(mgr, { mime: "image/svg+xml", data: PNG.toString("base64"), aspect: 2 })).statusCode).toBe(400);
    expect((await bgPut(mgr, { mime: "image/png", data: Buffer.alloc(6 * 1024 * 1024, 7).toString("base64"), aspect: 2 })).statusCode).toBe(413);
    expect((await bgPut(mgr, { mime: "image/png", data: PNG.toString("base64"), aspect: 2 })).statusCode).toBe(200);

    const doc = await get(await as("Viewer"));
    expect(doc.background).toMatchObject({ x: 0, y: 0, w: 40, h: 20, opacity: 0.5, version: 1 });
    const img = await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/layout/background`, headers: { cookie: await as("Viewer") } });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
    expect(img.rawPayload.equals(PNG)).toBe(true);

    // Moving and fading it is saved with the plan.
    expect((await save(mgr, [rack()], 1, { background: { x: 3, y: 4, w: 30, h: 15, opacity: 0.8 } })).statusCode).toBe(200);
    expect((await get(mgr)).background).toMatchObject({ x: 3, y: 4, w: 30, h: 15, opacity: 0.8 });
    expect((await ctx.app.inject({ method: "DELETE", url: `/sites/${ctx.world.siteId}/layout/background`, headers: { cookie: mgr } })).statusCode).toBe(200);
    expect((await get(mgr)).background).toBeNull();
    expect((await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/layout/background`, headers: { cookie: mgr } })).statusCode).toBe(404);
  });

  it("reports which locations stock left lately", async () => {
    const mgr = await as("Manager");
    await ctx.db.query("INSERT INTO inventory(tenant_id, site_id, product_id, location_id, lot, total) VALUES ($1,$2,$3,$4,'L1',10)", [ctx.world.tenantId, ctx.world.siteId, ctx.world.productId, ctx.world.locationId]);
    const inv = (await ctx.db.query("SELECT id FROM inventory LIMIT 1")).rows[0].id;
    const add = (delta: number, reason: string, ago: string) => ctx.db.query(`INSERT INTO ledger(tenant_id, site_id, inventory_id, product_id, location_id, lot, delta, balance, reason, created_at) VALUES ($1,$2,$3,$4,$5,'L1',$6,10,$7, now() - interval '${ago}')`, [ctx.world.tenantId, ctx.world.siteId, inv, ctx.world.productId, ctx.world.locationId, delta, reason]);
    await add(-4, "Shipment", "2 days"); await add(-3, "Pick line", "5 days"); await add(-9, "Shipment", "90 days"); await add(5, "Receipt", "1 day");
    const a = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/layout/activity?days=30`, headers: { cookie: mgr } })).json();
    expect(a.locations).toEqual([{ locationId: ctx.world.locationId, units: 7, lines: 2 }]);
    expect((await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/layout/activity?days=0`, headers: { cookie: mgr } })).statusCode).toBe(400);
  });
});
