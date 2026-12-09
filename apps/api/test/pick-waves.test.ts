import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Supervisor") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = (method: "GET" | "POST", path: string, cookie: string, payload?: object) => ctx.app.inject({ method, url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });

/** Stock A-01 has 5 (older lot) and B-01 has 20. SO-1 takes 4 from A-01; SO-2 takes the last 1 from A-01 and 3 from B-01. */
async function twoOrders() {
  await withTx(ctx.db, async (tx) => {
    await postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 5, lot: "L1", reason: "Receipt" });
    await postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.location2Id, delta: 20, lot: "L2", reason: "Receipt" });
  });
  await ctx.db.query("UPDATE inventory SET expires_at = now() + interval '30 days' WHERE lot = 'L1'");
  await ctx.db.query("UPDATE inventory SET expires_at = now() + interval '90 days' WHERE lot = 'L2'");
  const sup = await as("Supervisor");
  const ids: string[] = [];
  for (const n of ["SO-1", "SO-2"]) {
    const id = (await call("POST", "/orders", sup, { number: n, customer: "Acme", lines: [{ productId: ctx.world.productId, quantity: 4 }] })).json().id as string;
    await call("POST", `/orders/${id}/allocate`, sup);
    ids.push(id);
  }
  return { sup, op: await as("Operator"), ids };
}
const status = async (id: string) => (await ctx.db.query("SELECT status FROM orders WHERE id = $1", [id])).rows[0].status as string;

describe("pick waves", () => {
  it("a batch wave gives one aggregated pick list and finishes each order as its units are taken", async () => {
    const { sup, op, ids } = await twoOrders();
    expect((await call("GET", "/pick-waves/eligible", op)).json().orders.map((o: { orderNumber: string }) => o.orderNumber)).toEqual(["SO-1", "SO-2"]);
    expect((await call("POST", "/pick-waves", op, { kind: "batch" })).statusCode).toBe(403);
    const made = (await call("POST", "/pick-waves", sup, { kind: "batch" })).json();
    expect(made).toMatchObject({ number: "WAVE-0001", orders: 2 });
    expect((await call("GET", "/pick-waves/eligible", op)).json().orders).toEqual([]);
    const w = (await call("GET", `/pick-waves/${made.id}`, op)).json();
    expect(w.lines.map((l: { location: string; quantity: number }) => [l.location, l.quantity])).toEqual([["A-01", 5], ["B-01", 3]]);
    expect(w.lines[0].parts.map((p: { order: string; quantity: number }) => [p.order, p.quantity])).toEqual([["SO-1", 4], ["SO-2", 1]]);
    expect(w.zones.map((z: { zone: string }) => z.zone)).toEqual(["A", "B"]);
    const [a, b] = w.lines;
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: a.inventoryId, quantity: 5 })).statusCode).toBe(200);
    expect(await status(ids[0])).toBe("picked"); // SO-1 had all 4 units at A-01
    expect(await status(ids[1])).toBe("allocated"); // SO-2 still waits for B-01
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: b.inventoryId, quantity: 99 })).statusCode).toBe(200); // capped at 3
    expect(await status(ids[1])).toBe("picked");
    expect((await call("GET", "/pick-waves", op)).json().waves[0]).toMatchObject({ status: "completed", orders: 2, ordersDone: 2, units: 8, picked: 8 });
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: b.inventoryId, quantity: 1 })).statusCode).toBe(409);
  });

  it("a put-wall wave keeps picked units in the tote until they are sorted into the order slots", async () => {
    const { sup, op, ids } = await twoOrders();
    const made = (await call("POST", "/pick-waves", sup, { kind: "putwall", orderIds: ids })).json();
    const w = (await call("GET", `/pick-waves/${made.id}`, op)).json();
    expect(w.orders.map((o: { order: string; slot: number }) => [o.order, o.slot])).toEqual([["SO-1", 1], ["SO-2", 2]]);
    const tasks = (await call("GET", "/pick-tasks", op)).json().tasks;
    expect((await call("POST", `/pick-tasks/${tasks[0].id}/confirm`, op, { lineId: tasks[0].lines[0].id, quantity: 1 })).statusCode).toBe(409); // must be picked from the wave
    for (const l of w.lines) await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: l.inventoryId, quantity: l.quantity });
    expect(await status(ids[0])).toBe("allocated"); // picked into the tote, not sorted yet
    const [o1, o2] = w.orders;
    const sort = (o: { taskId: string }, quantity: number) => call("POST", `/pick-waves/${made.id}/sort`, op, { taskId: o.taskId, productId: ctx.world.productId, quantity });
    expect((await sort(o1, 3)).json()).toMatchObject({ slot: 1, orderComplete: false });
    expect((await sort(o1, 2)).statusCode).toBe(409); // only 1 more is needed
    expect((await sort(o1, 1)).json()).toMatchObject({ orderComplete: true });
    expect(await status(ids[0])).toBe("picked");
    expect((await sort(o1, 1)).statusCode).toBe(409); // already complete
    expect((await sort(o2, 4)).json()).toMatchObject({ slot: 2, orderComplete: true });
    expect((await call("GET", "/pick-waves", op)).json().waves[0].status).toBe("completed");
  });

  it("zones are taken by one picker each, and a wave can be cancelled only before picking starts", async () => {
    const { sup, op, ids } = await twoOrders();
    const made = (await call("POST", "/pick-waves", sup, { kind: "batch" })).json();
    expect((await call("POST", `/pick-waves/${made.id}/zones`, op, { zone: "A", key: "E1", name: "Sam" })).statusCode).toBe(200);
    expect((await call("POST", `/pick-waves/${made.id}/zones`, op, { zone: "A", key: "E2", name: "Ana" })).statusCode).toBe(409);
    expect((await call("POST", `/pick-waves/${made.id}/zones`, op, { zone: "B", key: "E2", name: "Ana" })).statusCode).toBe(200);
    const w = (await call("GET", `/pick-waves/${made.id}`, op)).json();
    expect(w.zones.map((z: { zone: string; assigneeName: string }) => [z.zone, z.assigneeName])).toEqual([["A", "Sam"], ["B", "Ana"]]);
    const a = w.lines.find((l: { zone: string }) => l.zone === "A");
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: a.inventoryId, quantity: 2, key: "E2" })).statusCode).toBe(409); // Ana is not on zone A
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: a.inventoryId, quantity: 2, key: "E1" })).statusCode).toBe(200);
    expect((await call("POST", `/pick-waves/${made.id}/cancel`, sup)).statusCode).toBe(409);
    expect(ids).toHaveLength(2);
  });

  it("cancelling an untouched wave frees its orders", async () => {
    const { sup, op } = await twoOrders();
    const made = (await call("POST", "/pick-waves", sup, { kind: "putwall", maxOrders: 1 })).json();
    expect(made.orders).toBe(1);
    expect((await call("POST", `/pick-waves/${made.id}/cancel`, sup)).json().status).toBe("cancelled");
    expect((await call("GET", "/pick-waves/eligible", op)).json().orders).toHaveLength(2);
    expect((await call("POST", "/pick-waves", sup, { kind: "batch", orderIds: ["00000000-0000-4000-8000-000000000000"] })).statusCode).toBe(422);
  });
});

describe("wave criteria, floor-plan zones and walking order", () => {
  it("builds a wave from the most urgent orders, and only those of one carrier when asked", async () => {
    const { sup, op } = await twoOrders();
    await ctx.db.query("UPDATE orders SET carrier = 'DHL Express', priority = 'urgent' WHERE number = 'SO-2'");
    const all = (await call("GET", "/pick-waves/eligible", op)).json().orders;
    expect(all.map((o: { orderNumber: string; priority: string; carrier: string }) => [o.orderNumber, o.priority, o.carrier])).toEqual([["SO-2", "urgent", "DHL Express"], ["SO-1", "normal", ""]]);
    expect((await call("GET", "/pick-waves/eligible?carrier=dhl%20express", op)).json().orders).toHaveLength(1);
    expect((await call("GET", "/pick-waves/eligible?minPriority=high", op)).json().orders.map((o: { orderNumber: string }) => o.orderNumber)).toEqual(["SO-2"]);
    expect((await call("GET", "/pick-waves/eligible?customer=nobody", op)).json().orders).toEqual([]);
    expect((await call("POST", "/pick-waves", sup, { kind: "batch", carrier: "Poste" })).statusCode).toBe(422);
    const made = (await call("POST", "/pick-waves", sup, { kind: "batch", maxOrders: 1 })).json();
    expect((await call("GET", `/pick-waves/${made.id}`, op)).json().orders[0].order).toBe("SO-2"); // the urgent one goes first
    expect((await call("GET", "/pick-waves/eligible", op)).json().orders.map((o: { orderNumber: string }) => o.orderNumber)).toEqual(["SO-1"]);
  });

  it("takes zones and the walking order from the floor plan", async () => {
    const { sup, op } = await twoOrders();
    const t = ctx.world.tenantId, s = ctx.world.siteId;
    const item = async (kind: string, x: number, y: number, w: number, h: number, label: string, props: object) =>
      (await ctx.db.query("INSERT INTO layout_items(id, tenant_id, site_id, kind, x, y, w, h, label, props) VALUES (gen_random_uuid(), $1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id", [t, s, kind, x, y, w, h, label, JSON.stringify(props)])).rows[0].id as string;
    const rackA = await item("rack", 0, 0, 10, 1, "RA", { prefix: "RA", bays: 10, levels: 1, type: "pick-bin", capacity: 0, zone: "FAST" }); // far from the door, zone set on the rack
    const rackB = await item("rack", 0, 10, 10, 1, "RB", { prefix: "RB", bays: 10, levels: 1, type: "pick-bin", capacity: 0 }); // near the door, inside the drawn zone COLD
    await item("zone", 0, 9, 20, 5, "COLD", { code: "COLD", type: "cold" });
    await item("door", 0, 20, 2, 2, "Dock", { type: "dock" });
    await ctx.db.query("UPDATE locations SET layout_item_id = $2, bay = 9, level = 1 WHERE id = $1", [ctx.world.locationId, rackA]); // A-01
    await ctx.db.query("UPDATE locations SET layout_item_id = $2, bay = 1, level = 1 WHERE id = $1", [ctx.world.location2Id, rackB]); // B-01
    const made = (await call("POST", "/pick-waves", sup, { kind: "batch" })).json();
    const w = (await call("GET", `/pick-waves/${made.id}`, op)).json();
    expect(w.lines.map((l: { location: string; step: number; zone: string }) => [l.location, l.step, l.zone])).toEqual([["B-01", 1, "COLD"], ["A-01", 2, "FAST"]]);
    expect(w.zones.map((z: { zone: string }) => z.zone)).toEqual(["COLD", "FAST"]);
  });

  it("a short pick can carry a reason, written to the audit log", async () => {
    const { sup, op } = await twoOrders();
    const made = (await call("POST", "/pick-waves", sup, { kind: "batch" })).json();
    const a = (await call("GET", `/pick-waves/${made.id}`, op)).json().lines[0];
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: a.inventoryId, quantity: 3, shortReason: "bogus" })).statusCode).toBe(400);
    expect((await call("POST", `/pick-waves/${made.id}/pick`, op, { inventoryId: a.inventoryId, quantity: 3, shortReason: "damaged" })).statusCode).toBe(200);
    const rows = (await ctx.db.query("SELECT details FROM audit_log WHERE action = 'pick.short'")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].details).toMatchObject({ location: "A-01", picked: 3, wanted: 5, reason: "damaged" });
  });
});
