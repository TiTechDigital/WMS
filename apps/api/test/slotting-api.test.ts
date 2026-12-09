import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Supervisor") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = (method: "GET" | "POST", path: string, cookie: string, payload?: object) => ctx.app.inject({ method, url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });

/** WIDGET is picked a lot but sits in reserve (B-01, far). GADGET is picked once and holds the pick face next to the dock (A-01). */
async function floor() {
  const t = ctx.world.tenantId, s = ctx.world.siteId;
  const gadget = (await ctx.db.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1,'GADGET-1','Gadget') RETURNING id", [t])).rows[0].id as string;
  const item = async (kind: string, x: number, y: number, w: number, h: number, label: string, props: object) =>
    (await ctx.db.query("INSERT INTO layout_items(id, tenant_id, site_id, kind, x, y, w, h, label, props) VALUES (gen_random_uuid(), $1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [t, s, kind, x, y, w, h, label, JSON.stringify(props)])).rows[0].id as string;
  const near = await item("rack", 0, 2, 10, 1, "RA", { prefix: "RA", bays: 10, levels: 1, type: "pick-bin", capacity: 0 });
  const far = await item("rack", 0, 60, 10, 1, "RB", { prefix: "RB", bays: 10, levels: 1, type: "pallet", capacity: 0 });
  await item("door", 0, 0, 2, 2, "Dock", { type: "dock" });
  await ctx.db.query("UPDATE locations SET layout_item_id = $2, bay = 1, level = 1 WHERE id = $1", [ctx.world.locationId, near]);
  await ctx.db.query("UPDATE locations SET layout_item_id = $2, bay = 1, level = 1 WHERE id = $1", [ctx.world.location2Id, far]);
  await withTx(ctx.db, async (tx) => {
    await postMovement(tx, { tenantId: t, siteId: s, productId: ctx.world.productId, locationId: ctx.world.location2Id, delta: 40, lot: "", reason: "Receipt" });
    await postMovement(tx, { tenantId: t, siteId: s, productId: gadget, locationId: ctx.world.locationId, delta: 10, lot: "", reason: "Receipt" });
  });
  const line = async (n: string, productId: string) => {
    const o = (await ctx.db.query("INSERT INTO orders(tenant_id, site_id, number, status) VALUES ($1,$2,$3,'shipped') RETURNING id", [t, s, n])).rows[0].id as string;
    await ctx.db.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,2)", [t, o, productId]);
  };
  for (let i = 0; i < 12; i++) await line(`W-${i}`, ctx.world.productId);
  await line("G-1", gadget);
  return { gadget };
}

describe("slotting", () => {
  it("builds a plan from real orders, stock and the floor plan, then releases it as transfer orders", async () => {
    const { gadget } = await floor();
    const sup = await as("Supervisor");
    const plan = (await call("GET", "/slotting?days=30&minSaving=10", sup)).json();
    expect(plan.basis).toBe("floor_plan");
    const flat = (await call("GET", "/slotting?days=30&minSaving=10&mode=flat", sup)).json();
    expect(flat.classes.map((c: { sku: string; abc: string; picks: number }) => [c.sku, c.abc, c.picks])).toEqual([["WIDGET-1", "A", 12], ["GADGET-1", "B", 1]]);
    expect(plan.classes.map((c: { sku: string; abc: string }) => [c.sku, c.abc])).toEqual([["WIDGET-1", "A"], ["GADGET-1", "B"]]); // recent demand is weighted, the classes are the same
    expect(plan.proposals).toHaveLength(1);
    const prop = plan.proposals[0];
    expect(prop).toMatchObject({ kind: "swap" });
    expect(prop.moves.map((m: { sku: string; from: string; to: string; quantity: number }) => [m.sku, m.from, m.to, m.quantity])).toEqual([["WIDGET-1", "B-01", "A-01", 40], ["GADGET-1", "A-01", "B-01", 10]]);
    expect(plan.savedM).toBeGreaterThan(0);
    expect(plan.proposedM).toBeLessThan(plan.currentM);

    expect((await call("POST", "/slotting/apply", await as("Viewer"), { ids: [prop.id] })).statusCode).toBe(403);
    expect((await call("POST", "/slotting/apply", sup, { ids: ["swap|nope"] })).statusCode).toBe(409);
    const made = (await call("POST", "/slotting/apply", sup, { days: 30, minSaving: 10, ids: [prop.id] }));
    expect(made.statusCode).toBe(201);
    expect(made.json()).toMatchObject({ created: 2, numbers: ["SLOT-0001", "SLOT-0002"] });
    const tos = (await call("GET", "/transfer-orders", sup)).json().transfers;
    expect(tos.map((x: { reason: string; status: string }) => [x.status, x.reason.startsWith("Slotting (swap)")])).toEqual([["requested", true], ["requested", true]]);

    // Once released, the products are not proposed again while their moves are open.
    expect((await call("GET", "/slotting?days=30&minSaving=10", sup)).json().proposals).toEqual([]);
    // The two halves of a swap are one group: completing either completes both.
    expect(tos.map((x: { groupKey: string }) => x.groupKey)).toEqual(["SG-0001", "SG-0001"]);
    const open = (await call("GET", "/slotting/open", sup)).json().groups;
    expect(open).toHaveLength(1);
    expect(open[0].moves.map((m: { sku: string; from: string; to: string }) => [m.sku, m.from, m.to])).toEqual([["WIDGET-1", "B-01", "A-01"], ["GADGET-1", "A-01", "B-01"]]);
    expect((await call("POST", `/transfer-orders/${tos[0].id}/status`, sup, { status: "completed" })).json()).toMatchObject({ status: "completed", moves: 2 });
    expect((await call("GET", "/transfer-orders", sup)).json().transfers.map((x: { status: string }) => x.status)).toEqual(["completed", "completed"]);
    expect((await call("GET", "/slotting/open", sup)).json().groups).toEqual([]);
    const where = async (pid: string) => (await ctx.db.query("SELECT lo.code FROM inventory i JOIN locations lo ON lo.id = i.location_id WHERE i.product_id = $1 AND i.total > 0", [pid])).rows.map((r) => r.code);
    expect(await where(ctx.world.productId)).toEqual(["A-01"]);
    expect(await where(gadget)).toEqual(["B-01"]);
    expect((await call("GET", "/slotting?days=30&minSaving=10", sup)).json().proposals).toEqual([]); // already well placed
  });

  it("moves only what fits when a location has a weight limit, leaving the rest where it is", async () => {
    const { gadget } = await floor();
    const sup = await as("Supervisor");
    await ctx.db.query("UPDATE products SET weight_kg = 2, length_cm = 50, width_cm = 40, height_cm = 25 WHERE id = $1", [ctx.world.productId]); // 2 kg, 0.05 m3 a unit
    await ctx.db.query("UPDATE products SET weight_kg = 1 WHERE id = $1", [gadget]);
    await ctx.db.query("UPDATE locations SET max_weight_kg = 30 WHERE id = $1", [ctx.world.locationId]); // A-01 takes 30 kg: the 10 gadgets weigh 10 kg, so only 10 widgets (20 kg) fit next to them
    const plan = (await call("GET", "/slotting?days=30&minSaving=10", sup)).json();
    const widget = plan.proposals[0].moves.find((m: { sku: string }) => m.sku === "WIDGET-1");
    expect(widget).toMatchObject({ quantity: 10, leftBehind: 30 });
    expect(plan.proposals[0].reason).toContain("30 units stay behind");
    const made = (await call("POST", "/slotting/apply", sup, { days: 30, minSaving: 10, ids: [plan.proposals[0].id] })).json();
    expect(made.created).toBe(1);
    const first = (await call("GET", "/transfer-orders", sup)).json().transfers[0];
    expect((await call("POST", `/transfer-orders/${first.id}/status`, sup, { status: "completed" })).statusCode).toBe(200);
    const rows = (await ctx.db.query("SELECT lo.code, i.total FROM inventory i JOIN locations lo ON lo.id = i.location_id WHERE i.product_id = $1 AND i.total > 0 ORDER BY lo.code", [ctx.world.productId])).rows;
    expect(rows).toEqual([{ code: "A-01", total: 10 }, { code: "B-01", total: 30 }]);
  });

  it("weighs recent and seasonal demand, and counts what is ordered together", async () => {
    const { gadget } = await floor();
    const t = ctx.world.tenantId, s = ctx.world.siteId, sup = await as("Supervisor");
    // GADGET sold a lot over the same period a year ago, and 3 recent orders hold both products.
    for (let i = 0; i < 10; i++) {
      const o = (await ctx.db.query("INSERT INTO orders(tenant_id, site_id, number, status, created_at) VALUES ($1,$2,$3,'shipped', now() - interval '364 days') RETURNING id", [t, s, `LY-${i}`])).rows[0].id as string;
      await ctx.db.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,1)", [t, o, gadget]);
    }
    for (let i = 0; i < 3; i++) {
      const o = (await ctx.db.query("INSERT INTO orders(tenant_id, site_id, number, status) VALUES ($1,$2,$3,'shipped') RETURNING id", [t, s, `BOTH-${i}`])).rows[0].id as string;
      for (const pid of [ctx.world.productId, gadget]) await ctx.db.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,1)", [t, o, pid]);
    }
    const picks = async (mode: string) => (await call("GET", `/slotting?days=30&mode=${mode}`, sup)).json().classes.find((c: { sku: string }) => c.sku === "GADGET-1").picks as number;
    const flat = await picks("flat"), recent = await picks("recent"), seasonal = await picks("seasonal");
    expect(flat).toBe(4); // G-1 and the 3 orders with both
    expect(recent).toBeGreaterThan(9); // all four are brand new: 4 x 2.376
    expect(recent).toBeLessThan(10);
    expect(seasonal).toBeCloseTo(0.5 * recent + 0.5 * 10, 0); // half recent, half the same period last year
    const pairs = (await call("GET", "/slotting?days=30", sup)).json().pairs;
    expect(pairs[0]).toMatchObject({ skuA: expect.any(String), orders: 3 });
    expect((await call("GET", "/slotting?days=30&affinity=0", sup)).json().pairs).toEqual([]);
  });

  it("reports when there is no floor plan, and nothing to propose without orders", async () => {
    const sup = await as("Supervisor");
    const plan = (await call("GET", "/slotting", sup)).json();
    expect(plan.basis).toBe("location_codes");
    expect(plan.proposals).toEqual([]);
    expect((await call("GET", "/slotting?days=1", sup)).statusCode).toBe(400);
  });
});
