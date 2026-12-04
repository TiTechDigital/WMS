import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { ledgerMismatches, postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const post = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
const stock = (qty: number, over: Record<string, unknown> = {}) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: qty, reason: "Receipt", ...over } as never));
const reg = (cookie: string, text: string) => post("/serials", cookie, { productId: ctx.world.productId, locationId: ctx.world.locationId, lot: "L1", text });

describe("serial numbers", () => {
  it("registers, lists with history, and rejects invalid, repeated, existing and excess serials", async () => {
    await stock(3);
    const op = await as("Operator");
    expect((await reg(op, "sn-001 SN-002")).statusCode).toBe(201);
    expect((await reg(op, "SN-002")).json().error).toBe("duplicate_serial");
    expect((await reg(op, "x!")).json().error).toBe("invalid_serials");
    expect((await reg(op, "SN-003 SN-003")).json().error).toBe("invalid_serials");
    expect((await reg(op, "SN-003 SN-004")).json().error).toBe("over_capacity"); // only 1 unit of room left
    const list = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/serials`, headers: { cookie: await as("Viewer") } })).json().serials;
    expect(list).toHaveLength(2);
    expect(list.find((s: { serial: string }) => s.serial === "SN-001")).toMatchObject({ status: "in_stock", sku: "WIDGET-1", locationCode: "A-01", lot: "L1" });
    expect(list[0].history[0]).toMatchObject({ status: "in_stock", by: "Test Operator" });
  });
  it("no stock at the location, or a viewer, is refused", async () => {
    const op = await as("Operator");
    expect((await reg(op, "SN-001")).json().error).toBe("no_stock");
    await stock(5);
    expect((await reg(await as("Viewer"), "SN-001")).statusCode).toBe(403);
  });
  it("concurrent registrations never exceed the units on hand", async () => {
    await stock(5);
    const op = await as("Operator");
    const r = await Promise.all(Array.from({ length: 6 }, (_, i) => reg(op, `SN-A${i}1 SN-A${i}2`)));
    expect(r.filter((x) => x.statusCode === 201)).toHaveLength(2); // 2 x 2 = 4 fits in 5, a third pair (6) does not
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM serial_units")).rows[0].n).toBe(4);
  });
  it("follows the lifecycle; shipping needs a ready order with a line for the product; history is append-only", async () => {
    await stock(5);
    const op = await as("Operator"), sup = await as("Supervisor");
    await reg(op, "SN-001");
    const to = (status: string, ref?: string) => post("/serials/SN-001/status", op, { status, ref });
    expect((await to("returned")).statusCode).toBe(409);
    const oid = (await post("/orders", sup, { number: "SO-1", customer: "C", lines: [{ productId: ctx.world.productId, quantity: 1 }] })).json().id;
    expect((await to("shipped", "SO-1")).statusCode).toBe(409); // order not ready
    await post(`/orders/${oid}/allocate`, sup); await post(`/orders/${oid}/pick`, op);
    expect((await to("shipped")).json().error).toBe("order_required");
    expect((await to("shipped", "SO-404")).statusCode).toBe(404);
    expect((await to("shipped", "SO-1")).json().status).toBe("shipped");
    expect((await to("returned")).statusCode).toBe(200);
    expect((await to("scrapped")).statusCode).toBe(200);
    expect((await to("in_stock")).statusCode).toBe(409);
    const h = (await ctx.db.query("SELECT status FROM serial_events ORDER BY id")).rows.map((r) => r.status);
    expect(h).toEqual(["in_stock", "shipped", "returned", "scrapped"]);
    await expect(ctx.db.query("UPDATE serial_events SET status = 'in_stock'")).rejects.toThrow();
  });
});

describe("kits", () => {
  async function kit() {
    const p2 = (await ctx.db.query("INSERT INTO products(tenant_id, sku, name) VALUES ($1,'PART-2','Part 2') RETURNING id", [ctx.world.tenantId])).rows[0].id as string;
    const k = (await ctx.db.query("INSERT INTO kits(tenant_id, sku, name) VALUES ($1,'KIT-1','Starter') RETURNING id", [ctx.world.tenantId])).rows[0].id as string;
    await ctx.db.query("INSERT INTO kit_components(kit_id, tenant_id, product_id, quantity) VALUES ($1,$2,$3,2), ($1,$2,$4,1)", [k, ctx.world.tenantId, ctx.world.productId, p2]);
    await stock(10); await stock(5, { productId: p2 });
    return { k, p2 };
  }
  const total = async (sku: string) => (await ctx.db.query("SELECT coalesce(sum(i.total),0)::int AS n FROM inventory i JOIN products p ON p.id = i.product_id WHERE p.sku = $1", [sku])).rows[0].n as number;
  it("a build consumes components through the ledger and lists with its recipe", async () => {
    const { k } = await kit();
    const op = await as("Operator");
    expect((await post(`/kits/${k}/build`, op, { number: "KB-1", quantity: 3 })).statusCode).toBe(201);
    expect(await total("WIDGET-1")).toBe(4); expect(await total("PART-2")).toBe(2);
    expect(await ledgerMismatches(ctx.db, ctx.world.tenantId)).toEqual([]);
    const kits = (await ctx.app.inject({ method: "GET", url: "/kits", headers: { cookie: op } })).json().kits;
    expect(kits[0]).toMatchObject({ sku: "KIT-1", name: "Starter" });
    expect(kits[0].components).toHaveLength(2);
    const builds = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/kit-builds`, headers: { cookie: op } })).json().builds;
    expect(builds[0]).toMatchObject({ number: "KB-1", quantity: 3, by: "Test Operator" });
  });
  it("not enough of any component changes nothing; held stock does not count; roles apply", async () => {
    const { k } = await kit();
    const op = await as("Operator");
    expect((await post(`/kits/${k}/build`, op, { number: "KB-1", quantity: 6 })).json().error).toBe("insufficient_components"); // needs 12 widgets, has 10
    expect(await total("WIDGET-1")).toBe(10); expect(await total("PART-2")).toBe(5);
    await ctx.db.query("UPDATE inventory SET hold = 'quarantine' WHERE product_id = $1", [ctx.world.productId]);
    expect((await post(`/kits/${k}/build`, op, { number: "KB-2", quantity: 1 })).statusCode).toBe(409);
    expect((await post(`/kits/${k}/build`, await as("Viewer"), { number: "KB-3", quantity: 1 })).statusCode).toBe(403);
  });
});
