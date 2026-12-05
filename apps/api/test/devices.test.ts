import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";
import { isPrivateHost } from "../src/routes/devices.js";
import { login, resetDb, seedWorld, useApp } from "./helpers.js";

const ctx = useApp();
const as = async (role: "Admin" | "Operator" | "Viewer") => (await login(ctx.app, ctx.world.users[role].email)).cookie;
const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, cookie: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });

describe("private printer addresses", () => {
  it("accepts only local network ranges", () => {
    for (const h of ["10.0.0.5", "192.168.1.50", "172.16.4.2", "172.31.255.1"]) expect(isPrivateHost(h), h).toBe(true);
    for (const h of ["8.8.8.8", "127.0.0.1", "172.32.0.1", "169.254.169.254", "example.com", "192.168.1.999", "0.0.0.0"]) expect(isPrivateHost(h), h).toBe(false);
  });
});

describe("handheld enrollment", () => {
  it("only an Admin registers devices, and the code works once", async () => {
    expect((await call("POST", "/devices", await as("Operator"), { kind: "handheld", name: "RF-01" })).statusCode).toBe(403);
    const admin = await as("Admin");
    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-01" })).json();
    expect(made.enrollmentCode).toMatch(/^[A-Z0-9]{8}$/);

    const op = await as("Operator");
    expect((await call("POST", "/devices/enroll", op, { code: "ZZZZZZZZ" })).statusCode).toBe(422);
    const ok = await call("POST", "/devices/enroll", op, { code: made.enrollmentCode.toLowerCase() });
    expect(ok.statusCode).toBe(200);
    const { deviceId, token } = ok.json();
    expect((await call("POST", "/devices/enroll", op, { code: made.enrollmentCode })).statusCode).toBe(422);

    expect((await call("POST", "/devices/heartbeat", op, { deviceId, token })).json()).toMatchObject({ active: true, name: "RF-01" });
    expect((await call("POST", "/devices/heartbeat", op, { deviceId, token: "x".repeat(30) })).json()).toMatchObject({ active: false, reason: "not_enrolled" });

    // Switching it off locks it from the server side.
    await call("PATCH", `/devices/${deviceId}`, admin, { active: false });
    expect((await call("POST", "/devices/heartbeat", op, { deviceId, token })).json()).toMatchObject({ active: false, reason: "disabled" });
    await call("PATCH", `/devices/${deviceId}`, admin, { active: true });
    // A new code cuts the old token off.
    const again = (await call("POST", `/devices/${deviceId}/enrollment`, admin)).json();
    expect((await call("POST", "/devices/heartbeat", op, { deviceId, token })).json().active).toBe(false);
    expect(again.enrollmentCode).toMatch(/^[A-Z0-9]{8}$/);
  });

  it("an expired code is refused", async () => {
    const admin = await as("Admin");
    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-02" })).json();
    await ctx.db.query("UPDATE devices SET enrollment_expires_at = now() - interval '1 minute'");
    expect((await call("POST", "/devices/enroll", await as("Operator"), { code: made.enrollmentCode })).statusCode).toBe(422);
  });

  it("a code from another company does not work", async () => {
    const admin = await as("Admin");
    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-03" })).json();
    await seedWorld(ctx.db, "other");
    const other = (await login(ctx.app, "operator@other.test", "other")).cookie;
    expect((await call("POST", "/devices/enroll", other, { code: made.enrollmentCode })).statusCode).toBe(422);
  });
});

describe("network printers", () => {
  it("refuses a public address and lists printers without their address for non-admins", async () => {
    const admin = await as("Admin");
    expect((await call("POST", "/devices", admin, { kind: "printer", name: "P-1", host: "8.8.8.8" })).statusCode).toBe(400);
    expect((await call("POST", "/devices", admin, { kind: "printer", name: "P-1", host: "192.168.1.50" })).statusCode).toBe(201);
    const list = (await call("GET", "/devices", await as("Operator"))).json().devices;
    expect(list).toHaveLength(1);
    expect(list[0].host).toBeUndefined();
    expect((await call("GET", "/devices", admin)).json().devices[0].host).toBe("192.168.1.50");
  });

  it("sends ZPL to the printer and reports an unreachable one", async () => {
    const sent: { host: string; port: number; data: string }[] = [];
    let fail = false;
    const db = createPool();
    const app = buildApp(db, { printerSend: async (host, port, data) => { if (fail) throw new Error("connection refused"); sent.push({ host, port, data }); } });
    await app.ready();
    await resetDb(db);
    const w = await seedWorld(db);
    const c = (await login(app, w.users.Admin.email)).cookie;
    const id = (await app.inject({ method: "POST", url: "/devices", headers: { cookie: c }, payload: { kind: "printer", name: "P-2", host: "10.1.2.3" } })).json().id;
    const op = (await login(app, w.users.Operator.email)).cookie;
    const ok = await app.inject({ method: "POST", url: `/devices/${id}/print`, headers: { cookie: op }, payload: { zpl: "^XA^FDhi^FS^XZ" } });
    expect(ok.statusCode).toBe(200);
    expect(sent).toEqual([{ host: "10.1.2.3", port: 9100, data: "^XA^FDhi^FS^XZ" }]);
    fail = true;
    const bad = await app.inject({ method: "POST", url: `/devices/${id}/print`, headers: { cookie: op, "x-locale": "it" }, payload: { zpl: "^XA^XZ" } });
    expect(bad.statusCode).toBe(502);
    expect((await app.inject({ method: "POST", url: `/devices/${id}/print`, headers: { cookie: (await login(app, w.users.Viewer.email)).cookie }, payload: { zpl: "^XA^XZ" } })).statusCode).toBe(403);
    await app.close(); await db.end();
  });
});
