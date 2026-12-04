import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";
import { DEFAULT_RULES } from "@/lib/domain/rules";

const ctx = useApp();
const as = async (r: "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = (method: "GET" | "POST" | "PUT", url: string, cookie: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });
const site = () => `/sites/${ctx.world.siteId}`;
const stock = (lot: string, over: Record<string, unknown> = {}) => withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: 5, lot, reason: "Receipt", ...over } as never));

describe("catalog", () => {
  it("edits a product and imports many all-or-nothing", async () => {
    const mgr = await as("Manager");
    expect((await call("PUT", `/products/${ctx.world.productId}`, mgr, { name: "Widget XL", unitCost: 3.5, minStock: 2, maxStock: 10 })).statusCode).toBe(200);
    expect((await call("GET", "/products", mgr)).json().products[0]).toMatchObject({ name: "Widget XL", unitCost: 3.5, maxStock: 10 });
    expect((await call("PUT", `/products/${ctx.world.productId}`, mgr, { name: "X", minStock: 9, maxStock: 1 })).statusCode).toBe(422);
    const ok = await call("POST", "/products/import", mgr, { rows: [{ sku: "widget-1", name: "Renamed" }, { sku: "new-1", name: "New one", unitPrice: 2 }] });
    expect(ok.json()).toEqual({ created: 1, updated: 1 });
    const bad = await call("POST", "/products/import", mgr, { rows: [{ sku: "ok-1", name: "A" }, { sku: "bad-1", name: "B", minStock: 5, maxStock: 1 }] });
    expect(bad.statusCode).toBe(422);
    expect((await ctx.db.query("SELECT count(*)::int AS n FROM products WHERE sku = 'OK-1'")).rows[0].n).toBe(0);
    expect((await call("POST", "/products/import", mgr, { rows: [{ sku: "a" }, { sku: "A" }] })).json().error).toBe("duplicate_sku");
    expect((await call("PUT", `/products/${ctx.world.productId}`, await as("Operator"), { name: "no" })).statusCode).toBe(403);
  });
  it("recalls a lot (all records, once) and quarantines expired stock", async () => {
    await stock("LOT-A"); await stock("LOT-A", { locationId: ctx.world.location2Id }); await stock("LOT-B");
    const sup = await as("Supervisor");
    expect((await call("POST", `${site()}/recall`, sup, { lot: "lot-a", reason: "Contamination" })).json().held).toBe(2);
    expect((await call("POST", `${site()}/recall`, sup, { lot: "LOT-A" })).json().held).toBe(0);
    const held = (await ctx.db.query("SELECT lot, hold FROM inventory ORDER BY lot")).rows;
    expect(held.filter((r) => r.hold === "quarantine").map((r) => r.lot)).toEqual(["LOT-A", "LOT-A"]);
    await ctx.db.query("UPDATE inventory SET expires_at = now() - interval '1 day' WHERE lot = 'LOT-B'");
    expect((await call("POST", `${site()}/quarantine-expired`, sup)).json().held).toBe(1);
    expect((await call("POST", `${site()}/recall`, await as("Operator"), { lot: "LOT-B" })).statusCode).toBe(403);
  });
  it("blocks a location", async () => {
    expect((await call("POST", `${site()}/locations/${ctx.world.locationId}/status`, await as("Supervisor"), { status: "blocked" })).statusCode).toBe(200);
    expect((await ctx.db.query("SELECT status FROM locations WHERE id = $1", [ctx.world.locationId])).rows[0].status).toBe("blocked");
    expect((await call("POST", `${site()}/locations/${ctx.world.locationId}/status`, await as("Operator"), { status: "active" })).statusCode).toBe(403);
  });
  it("saves valid rules only and keeps master records per company", async () => {
    const adm = await as("Admin");
    expect((await call("GET", "/rules", adm)).json().rules).toBeNull();
    const bad = { ...DEFAULT_RULES, allocation: { ...DEFAULT_RULES.allocation, minShelfLifeDays: 9999 } };
    expect((await call("PUT", "/rules", adm, bad)).statusCode).toBe(422);
    expect((await call("PUT", "/rules", adm, DEFAULT_RULES)).statusCode).toBe(200);
    expect((await call("GET", "/rules", await as("Viewer"))).json().rules.allocation.strategy).toBe(DEFAULT_RULES.allocation.strategy);
    const mgr = await as("Manager");
    await call("PUT", "/master/supplier/SUP-1", mgr, { name: "Acme Supply", code: "SUP-1", leadTimeDays: 4 });
    await call("PUT", "/master/supplier/SUP-1", mgr, { name: "Acme Supply Ltd", code: "SUP-1", leadTimeDays: 5 });
    const list = (await call("GET", "/master/supplier", await as("Viewer"))).json().records;
    expect(list).toEqual([{ name: "Acme Supply Ltd", code: "SUP-1", leadTimeDays: 5, id: "SUP-1" }]);
    expect((await call("PUT", "/master/employee/E1", await as("Operator"), { name: "x" })).statusCode).toBe(403);
    expect((await call("GET", "/master/bogus", mgr)).statusCode).toBe(400);
  });
});
