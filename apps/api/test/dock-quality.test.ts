import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { postMovement } from "../src/services/ledger.js";
import { withTx } from "../src/db.js";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Viewer") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const post = (path: string, cookie: string, payload?: object) => ctx.app.inject({ method: "POST", url: `/sites/${ctx.world.siteId}${path}`, headers: { cookie }, payload });
const door = async (code = "D-01") => (await ctx.db.query("INSERT INTO locations(tenant_id, site_id, code, type) VALUES ($1,$2,$3,'dock') RETURNING id", [ctx.world.tenantId, ctx.world.siteId, code])).rows[0].id as string;
const appt = (doorId: string, number: string, start: string, end: string) => ({ number, doorId, direction: "inbound", carrier: "UPS", start, end });

describe("dock appointments", () => {
  it("books a door and refuses an overlapping booking, but allows back-to-back", async () => {
    const sup = await as("Supervisor"), d = await door();
    expect((await post("/dock-appointments", sup, appt(d, "APT-1", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z"))).statusCode).toBe(201);
    const clash = await post("/dock-appointments", sup, appt(d, "APT-2", "2026-12-10T09:30:00Z", "2026-12-10T10:30:00Z"));
    expect(clash.statusCode).toBe(409); expect(clash.json().error).toBe("door_booked");
    expect((await post("/dock-appointments", sup, appt(d, "APT-3", "2026-12-10T10:00:00Z", "2026-12-10T11:00:00Z"))).statusCode).toBe(201);
    expect((await post("/dock-appointments", sup, appt(await door("D-02"), "APT-4", "2026-12-10T09:30:00Z", "2026-12-10T10:30:00Z"))).statusCode).toBe(201);
  });
  it("two people booking the same door at the same instant: exactly one wins", async () => {
    const sup = await as("Supervisor"), d = await door();
    const r = await Promise.all([1, 2, 3, 4].map((i) => post("/dock-appointments", sup, appt(d, `APT-${i}`, "2026-12-11T09:00:00Z", "2026-12-11T10:00:00Z"))));
    expect(r.filter((x) => x.statusCode === 201)).toHaveLength(1);
  });
  it("a cancelled booking frees the door; statuses follow the rules; slots are validated", async () => {
    const sup = await as("Supervisor"), d = await door();
    const id = (await post("/dock-appointments", sup, appt(d, "APT-1", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z"))).json().id;
    expect((await post(`/dock-appointments/${id}/status`, sup, { status: "cancelled" })).statusCode).toBe(200);
    expect((await post(`/dock-appointments/${id}/status`, sup, { status: "checked_in" })).statusCode).toBe(409);
    expect((await post("/dock-appointments", sup, appt(d, "APT-2", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z"))).statusCode).toBe(201);
    expect((await post("/dock-appointments", sup, appt(d, "APT-3", "2026-12-12T09:00:00Z", "2026-12-12T15:00:00Z"))).statusCode).toBe(422);
    expect((await post("/dock-appointments", sup, appt(d, "APT-4", "2026-12-12T10:00:00Z", "2026-12-12T09:00:00Z"))).statusCode).toBe(422);
    expect((await post("/dock-appointments", sup, appt(ctx.world.locationId, "APT-5", "2026-12-13T09:00:00Z", "2026-12-13T10:00:00Z"))).statusCode).toBe(422); // not a dock
    expect((await post("/dock-appointments", await as("Operator"), appt(d, "APT-6", "2026-12-14T09:00:00Z", "2026-12-14T10:00:00Z"))).statusCode).toBe(403);
    const list = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/dock-appointments`, headers: { cookie: await as("Viewer") } })).json().appointments;
    expect(list.find((a: { number: string }) => a.number === "APT-1")).toMatchObject({ door: "D-01", status: "cancelled" });
  });
});

describe("quality inspections", () => {
  async function stock(qty = 200) {
    await withTx(ctx.db, (tx) => postMovement(tx, { tenantId: ctx.world.tenantId, siteId: ctx.world.siteId, productId: ctx.world.productId, locationId: ctx.world.locationId, delta: qty, reason: "Receipt" }));
    return (await ctx.db.query("SELECT id FROM inventory")).rows[0].id as string;
  }
  const hold = async () => (await ctx.db.query("SELECT hold FROM inventory")).rows[0].hold as string | null;
  it("opening holds the stock; a passing sample releases it", async () => {
    const inv = await stock(), op = await as("Operator");
    const id = (await post("/inspections", op, { number: "QC-1", inventoryId: inv, kind: "qc" })).json().id;
    expect(await hold()).toBe("qc_hold");
    expect((await post("/inspections", op, { number: "QC-2", inventoryId: inv, kind: "qc" })).json().error).toBe("already_open");
    expect((await post(`/inspections/${id}/record`, op, { defects: 0, critical: false })).json()).toMatchObject({ status: "passed", disposition: "release" });
    expect(await hold()).toBeNull();
  });
  it("too many defects, or a critical one, fail the lot and keep it out of use", async () => {
    const inv = await stock(), op = await as("Operator");
    const id = (await post("/inspections", op, { number: "QC-1", inventoryId: inv, kind: "qc" })).json().id;
    const r = await post(`/inspections/${id}/record`, op, { defects: 0, critical: true });
    expect(r.json().status).toBe("failed");
    expect(await hold()).not.toBeNull();
    expect((await post(`/inspections/${id}/record`, op, { defects: 0, critical: false })).statusCode).toBe(409);
  });
  it("a damage report fails at once and marks the stock damaged; roles and unknown stock are checked", async () => {
    const inv = await stock(), op = await as("Operator");
    expect((await post("/inspections", op, { number: "DM-1", inventoryId: inv, kind: "damage", notes: "crushed" })).statusCode).toBe(201);
    expect(await hold()).toBe("damaged");
    const list = (await ctx.app.inject({ method: "GET", url: `/sites/${ctx.world.siteId}/inspections`, headers: { cookie: await as("Viewer") } })).json().inspections[0];
    expect(list).toMatchObject({ number: "DM-1", kind: "damage", status: "failed", sku: "WIDGET-1", inspector: "Test Operator" });
    expect((await post("/inspections", await as("Viewer"), { number: "QC-9", inventoryId: inv, kind: "qc" })).statusCode).toBe(403);
    expect((await post("/inspections", op, { number: "QC-8", inventoryId: "00000000-0000-0000-0000-000000000000", kind: "qc" })).statusCode).toBe(404);
  });
});
