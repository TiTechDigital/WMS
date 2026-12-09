import { describe, expect, it } from "vitest";
import { login, useApp } from "./helpers.js";
import { defaultDesign } from "@/lib/design";
import { defaultTemplate } from "@/lib/label-template";

const ctx = useApp();
const as = async (r: "Operator" | "Supervisor" | "Admin" | "Manager") => (await login(ctx.app, ctx.world.users[r].email)).cookie;
const call = async (method: "GET" | "POST" | "PUT" | "DELETE", url: string, cookie: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });

describe("print designs", () => {
  it("saves, lists, makes default, duplicates and deletes", async () => {
    const admin = await as("Admin");
    const d = defaultDesign("lpn");
    const r1 = await call("POST", "/designs", admin, { kind: "lpn", name: "Standard", design: d });
    expect(r1.statusCode).toBe(201);
    const id1 = r1.json().id as string;
    const r2 = await call("POST", "/designs", admin, { kind: "lpn", name: "Big", design: { ...d, name: "Big" } });
    const id2 = r2.json().id as string;
    let list = (await call("GET", "/designs?kind=lpn", admin)).json().designs;
    expect(list.map((x: { name: string; isDefault: boolean }) => [x.name, x.isDefault])).toEqual([["Standard", true], ["Big", false]]);
    expect((await call("POST", `/designs/${id2}/default`, admin)).statusCode).toBe(200);
    list = (await call("GET", "/designs?kind=lpn", admin)).json().designs;
    expect(list.find((x: { isDefault: boolean }) => x.isDefault).name).toBe("Big");
    expect((await call("POST", "/designs", admin, { kind: "lpn", name: "Big", design: d })).statusCode).toBe(409);
    const dup = await call("POST", `/designs/${id2}/duplicate`, admin);
    expect(dup.statusCode).toBe(201);
    list = (await call("GET", "/designs?kind=lpn", admin)).json().designs;
    expect(list.map((x: { name: string }) => x.name)).toContain("Big (copy)");
    expect((await call("PUT", `/designs/${id1}`, admin, { name: "Renamed", design: { ...d, name: "Renamed", page: { w: 80, h: 120 } } })).statusCode).toBe(200);
    // deleting the default promotes another one
    expect((await call("DELETE", `/designs/${id2}`, admin)).statusCode).toBe(200);
    list = (await call("GET", "/designs?kind=lpn", admin)).json().designs;
    expect(list.filter((x: { isDefault: boolean }) => x.isDefault)).toHaveLength(1);
    expect((await call("DELETE", `/designs/${id2}`, admin)).statusCode).toBe(404);
  });

  it("refuses invalid designs and the wrong kind, and needs settings.edit", async () => {
    const admin = await as("Admin"), op = await as("Operator");
    const d = defaultDesign("location");
    expect((await call("POST", "/designs", admin, { kind: "location", name: "x", design: { ...d, elements: [{ id: "a", type: "barcode", x: 0, y: 0, w: 20, h: 10, symbology: "ean13", data: "12" }] } })).statusCode).toBe(422);
    expect((await call("POST", "/designs", admin, { kind: "item", name: "x", design: d })).statusCode).toBe(422);
    expect((await call("POST", "/designs", admin, { kind: "location", name: "x", design: { nope: 1 } })).statusCode).toBe(422);
    expect((await call("POST", "/designs", op, { kind: "location", name: "x", design: d })).statusCode).toBe(403);
    // anyone signed in can read the designs, because printing needs them
    expect((await call("GET", "/designs", op)).statusCode).toBe(200);
  });

  it("stores barcode formats and checks the data", async () => {
    const admin = await as("Admin");
    const ok = await call("POST", "/designs", admin, { kind: "barcode_format", name: "Pallet SSCC", design: { symbology: "gs1-128", data: "(00){id}", readable: true } });
    expect(ok.statusCode).toBe(201);
    expect((await call("POST", "/designs", admin, { kind: "barcode_format", name: "Bad", design: { symbology: "ean13", data: "12", readable: false } })).statusCode).toBe(422);
    expect((await call("POST", "/designs", admin, { kind: "barcode_format", name: "Bad2", design: { symbology: "nope", data: "12", readable: false } })).statusCode).toBe(422);
    const list = (await call("GET", "/designs?kind=barcode_format", admin)).json().designs;
    expect(list).toHaveLength(1);
  });

  it("shows an old-style label design, converted, until a new one is saved", async () => {
    const admin = await as("Admin");
    await call("PUT", "/label-templates/location", admin, defaultTemplate("location"));
    let list = (await call("GET", "/designs?kind=location", admin)).json().designs;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ legacy: true, isDefault: true });
    expect(list[0].design.version).toBe(2);
    await call("POST", "/designs", admin, { kind: "location", name: "New", design: defaultDesign("location") });
    list = (await call("GET", "/designs?kind=location", admin)).json().designs;
    expect(list.some((x: { legacy?: boolean }) => x.legacy)).toBe(false);
  });

  it("gives a packing slip everything it prints for an order", async () => {
    const sup = await as("Supervisor");
    const id = (await call("POST", `/sites/${ctx.world.siteId}/orders`, sup, { number: "SO-PD1", customer: "Acme", lines: [{ productId: ctx.world.productId, quantity: 3 }] })).json().id as string;
    await ctx.db.query("UPDATE orders SET ship_to = $2 WHERE id = $1", [id, JSON.stringify({ name: "Mario Rossi", company: "Acme", street1: "Via Roma 1", city: "Novara", postalCode: "28100", province: "NO", country: "IT" })]);
    const r = await call("GET", `/orders/${id}/print-data`, sup);
    expect(r.statusCode).toBe(200);
    const { fields, rows } = r.json();
    expect(fields).toMatchObject({ order: "SO-PD1", customer: "Acme", totalLines: "1", totalUnits: "3" });
    expect(fields.shipTo).toBe("Acme\nMario Rossi\nVia Roma 1\n28100 Novara NO\nIT");
    expect(fields.company).toEqual(expect.any(String));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ line: 1, quantity: 3 });
    expect((await call("GET", `/orders/SO-PD1/print-data`, sup)).json().fields.order).toBe("SO-PD1"); // the app knows orders by number
    expect((await call("GET", `/orders/00000000-0000-4000-8000-000000000000/print-data`, sup)).statusCode).toBe(404);
  });
});
