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
    expect(plan.classes.map((c: { sku: string; abc: string; picks: number }) => [c.sku, c.abc, c.picks])).toEqual([["WIDGET-1", "A", 12], ["GADGET-1", "B", 1]]);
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
    // Completing the transfers moves the stock.
    for (const t of tos) expect((await call("POST", `/transfer-orders/${t.id}/status`, sup, { status: "completed" })).statusCode).toBe(200);
    const where = async (pid: string) => (await ctx.db.query("SELECT lo.code FROM inventory i JOIN locations lo ON lo.id = i.location_id WHERE i.product_id = $1 AND i.total > 0", [pid])).rows.map((r) => r.code);
    expect(await where(ctx.world.productId)).toEqual(["A-01"]);
    expect(await where(gadget)).toEqual(["B-01"]);
    expect((await call("GET", "/slotting?days=30&minSaving=10", sup)).json().proposals).toEqual([]); // already well placed
  });

  it("reports when there is no floor plan, and nothing to propose without orders", async () => {
    const sup = await as("Supervisor");
    const plan = (await call("GET", "/slotting", sup)).json();
    expect(plan.basis).toBe("location_codes");
    expect(plan.proposals).toEqual([]);
    expect((await call("GET", "/slotting?days=1", sup)).statusCode).toBe(400);
  });
});
