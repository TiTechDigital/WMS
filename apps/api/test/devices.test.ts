import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";
import { isPrivateHost } from "../src/routes/devices.js";
import { login, resetDb, seedWorld, useApp, runtimeDb } from "./helpers.js";

const ctx = useApp();
const as = async (role: "Admin" | "Operator" | "Viewer") => (await login(ctx.app, ctx.world.users[role].email)).cookie;
const call = (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, cookie: string, payload?: object) => ctx.app.inject({ method, url, headers: { cookie }, payload });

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
    // The sessions opened on it are ended at once, so the old cookie no longer works at all.
    expect((await call("POST", "/devices/heartbeat", op, { deviceId, token })).statusCode).toBe(401);
    const op2 = await as("Operator");
    expect((await call("POST", "/devices/heartbeat", op2, { deviceId, token })).json()).toMatchObject({ active: false, reason: "disabled" });
    await call("PATCH", `/devices/${deviceId}`, admin, { active: true });
    // A new code cuts the old token off.
    const again = (await call("POST", `/devices/${deviceId}/enrollment`, admin)).json();
    expect((await call("POST", "/devices/heartbeat", op2, { deviceId, token })).json().active).toBe(false);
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
    const app = buildApp(runtimeDb(), { printerSend: async (host, port, data) => { if (fail) throw new Error("connection refused"); sent.push({ host, port, data }); } });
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


describe("print agent and device enforcement", () => {
  it("a printer behind an agent queues labels the agent collects, and a bad key gets nothing", async () => {
    const admin = await as("Admin");
    const ag = (await call("POST", "/devices", admin, { kind: "agent", name: "AGENT-DOCK" })).json();
    expect(ag.enrollmentCode).toMatch(/^[A-Z0-9]{8}$/);
    const enrolled = await ctx.app.inject({ method: "POST", url: "/agent/enroll", payload: { code: ag.enrollmentCode } });
    expect(enrolled.statusCode).toBe(200);
    const key = enrolled.json().key as string;
    expect((await ctx.app.inject({ method: "POST", url: "/agent/enroll", payload: { code: ag.enrollmentCode } })).statusCode).toBe(422);
    const auth = { authorization: `Bearer ${key}` };

    const pr = (await call("POST", "/devices", admin, { kind: "printer", name: "ZB-1", host: "192.168.1.50", agentId: ag.id })).json();
    const sent = await call("POST", `/devices/${pr.id}/print`, admin, { zpl: "^XA^FDhi^FS^XZ" });
    expect(sent.json()).toMatchObject({ ok: true, queued: true });

    expect((await ctx.app.inject({ method: "GET", url: "/agent/jobs", headers: { authorization: "Bearer " + "0".repeat(36) + ".x".repeat(15) } })).statusCode).toBe(401);
    const jobs = (await ctx.app.inject({ method: "GET", url: "/agent/jobs", headers: auth })).json().jobs;
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ host: "192.168.1.50", port: 9100, zpl: "^XA^FDhi^FS^XZ" });
    // Claimed once: a second poll right away gets nothing.
    expect((await ctx.app.inject({ method: "GET", url: "/agent/jobs", headers: auth })).json().jobs).toHaveLength(0);
    expect((await ctx.app.inject({ method: "POST", url: `/agent/jobs/${jobs[0].id}/result`, headers: auth, payload: { ok: true } })).statusCode).toBe(200);
    expect((await call("GET", "/devices/print-jobs", admin)).json().jobs[0]).toMatchObject({ printer: "ZB-1", status: "printed" });
    // Not a printer of another agent: an agent only gets jobs for printers assigned to it.
    expect((await call("POST", "/devices", admin, { kind: "printer", name: "ZB-2", host: "192.168.1.51", agentId: "00000000-0000-4000-8000-000000000000" })).statusCode).toBe(422);
  });

  it("a switched-off handheld is refused by the server, and the company can require enrolled devices", async () => {
    const admin = await as("Admin"), op = await as("Operator");
    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-9" })).json();
    const { deviceId, token } = (await call("POST", "/devices/enroll", op, { code: made.enrollmentCode })).json();
    const withDev = { cookie: op, "x-device-id": deviceId, "x-device-token": token };
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: withDev })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/devices", headers: withDev })).statusCode).toBe(200);
    expect((await ctx.app.inject({ method: "GET", url: "/devices", headers: { ...withDev, "x-device-token": "y".repeat(40) } })).json()).toMatchObject({ error: "device_locked" });

    // Policy: writes claiming to come from a handheld need an enrolled device.
    await ctx.app.inject({ method: "PUT", url: "/device-policy", headers: { cookie: admin }, payload: { requireEnrolledHandhelds: true } });
    expect((await ctx.app.inject({ method: "PUT", url: "/device-policy", headers: { cookie: op }, payload: { requireEnrolledHandhelds: false } })).statusCode).toBe(403);
    const write = (h: object) => ctx.app.inject({ method: "POST", url: "/devices/heartbeat", headers: { cookie: op, ...h }, payload: { deviceId, token } });
    expect((await ctx.app.inject({ method: "POST", url: "/devices/enroll", headers: { cookie: op, "x-client": "handheld" }, payload: { code: "ZZZZZZZZ" } })).statusCode).toBe(422); // enrolling stays possible
    const blocked = await ctx.app.inject({ method: "POST", url: "/devices", headers: { cookie: admin, "x-client": "handheld" }, payload: { kind: "handheld", name: "RF-X" } });
    expect(blocked.json()).toMatchObject({ error: "device_required" });
    expect((await ctx.app.inject({ method: "GET", url: "/device-policy", headers: { ...withDev, "x-client": "handheld" } })).json()).toMatchObject({ requireEnrolledHandhelds: true });
    expect((await write({})).statusCode).toBe(200);

    // Switching the device off locks it everywhere, even with the right key.
    await call("PATCH", `/devices/${deviceId}`, admin, { active: false });
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: withDev })).statusCode).toBe(401); // the session opened on it ended with it
    const fresh = await as("Operator");
    expect((await ctx.app.inject({ method: "GET", url: "/auth/me", headers: { cookie: fresh, "x-device-id": deviceId, "x-device-token": token } })).statusCode).toBe(200); // auth routes stay open so the screen can show the lock
    expect((await ctx.app.inject({ method: "GET", url: "/devices", headers: { cookie: fresh, "x-device-id": deviceId, "x-device-token": token } })).json()).toMatchObject({ error: "device_locked" });
  });
});


describe("handheld rules and device health", () => {
  it("rules have defaults, an Admin changes them, and a heartbeat stores what the device reports", async () => {
    const admin = await as("Admin"), op = await as("Operator");
    expect((await call("GET", "/device-policy", op)).json().rules).toEqual({ confirmLocation: true, shortPickReason: false, fefo: "warn" });
    expect((await call("PUT", "/device-policy", op, { rules: { fefo: "block" } })).statusCode).toBe(403);
    expect((await call("PUT", "/device-policy", admin, { rules: { fefo: "strict" } })).statusCode).toBe(400);
    expect((await call("PUT", "/device-policy", admin, { rules: { fefo: "block", shortPickReason: true } })).statusCode).toBe(200);
    expect((await call("GET", "/device-policy", op)).json()).toMatchObject({ requireEnrolledHandhelds: false, rules: { confirmLocation: true, shortPickReason: true, fefo: "block" } });
    await call("PUT", "/device-policy", admin, { rules: { fefo: "warn", shortPickReason: false } });

    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-H" })).json();
    const { deviceId, token } = (await call("POST", "/devices/enroll", op, { code: made.enrollmentCode })).json();
    await call("POST", "/devices/heartbeat", op, { deviceId, token, health: { battery: 17, charging: false, network: "4g", version: "web" } });
    const row = (await call("GET", "/devices", admin)).json().devices.find((d: { id: string }) => d.id === deviceId);
    expect(row.health).toMatchObject({ battery: 17, charging: false });
  });
});


describe("remote device management", () => {
  it("settings and commands reach the device at its next check-in, and a command runs once", async () => {
    const admin = await as("Admin"), op = await as("Operator");
    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-M" })).json();
    const { deviceId, token } = (await call("POST", "/devices/enroll", op, { code: made.enrollmentCode })).json();
    expect((await call("PUT", `/devices/${deviceId}/config`, op, { scanner: { suffix: "Tab" } })).statusCode).toBe(403);
    expect((await call("PUT", `/devices/${deviceId}/config`, admin, { scanner: { suffix: "Space" } })).statusCode).toBe(400);
    expect((await call("PUT", `/devices/${deviceId}/config`, admin, { scanner: { suffix: "Tab", prefix: "#", maxGapMs: 90 }, feedback: { vibrate: false } })).statusCode).toBe(200);
    expect((await call("POST", `/devices/${deviceId}/command`, admin, { command: "reload" })).statusCode).toBe(200);

    const beat = async (ack?: string) => (await call("POST", "/devices/heartbeat", op, { deviceId, token, ...(ack ? { ack } : {}) })).json();
    expect(await beat()).toMatchObject({ active: true, config: { scanner: { suffix: "Tab", prefix: "#", maxGapMs: 90 }, feedback: { vibrate: false } }, command: "reload" });
    expect((await beat()).command).toBe("reload"); // not forgotten until the device confirms
    expect((await beat("signout")).command).toBe("reload"); // the wrong confirmation changes nothing
    expect((await beat("reload")).command).toBeNull();
    expect((await beat()).command).toBeNull();
    // Admins see config and command; other people do not see them at all.
    const row = (await call("GET", "/devices", admin)).json().devices.find((d: { id: string }) => d.id === deviceId);
    expect(row.config.scanner.suffix).toBe("Tab");
    expect((await call("POST", `/devices/${deviceId}/command`, admin, { command: "format" })).statusCode).toBe(400);
  });
});


describe("label designs", () => {
  it("an Admin saves a design, everyone can read it, a bad design is refused", async () => {
    const admin = await as("Admin"), op = await as("Operator");
    const t = { kind: "location", name: "Mine", widthDots: 600, heightDots: 300, elements: [{ type: "text", x: 10, y: 10, size: 60, text: "{code}" }] };
    expect((await call("PUT", "/label-templates/location", op, t)).statusCode).toBe(403);
    expect((await call("PUT", "/label-templates/location", admin, t)).statusCode).toBe(200);
    expect((await call("PUT", "/label-templates/lpn", admin, t)).statusCode).toBe(422); // a location design cannot be saved as a pallet label
    expect((await call("PUT", "/label-templates/location", admin, { ...t, widthDots: 5 })).statusCode).toBe(422);
    expect((await call("PUT", "/label-templates/location", admin, { ...t, elements: [{ type: "text", x: 10, y: 10, size: 60, text: "{nope}" }] })).json().message).toContain("not a field");
    expect((await call("PUT", "/label-templates/shoe", admin, t)).statusCode).toBe(400);
    expect((await call("GET", "/label-templates", op)).json().templates.location.name).toBe("Mine");
    expect((await call("DELETE", "/label-templates/location", admin)).statusCode).toBe(200);
    expect((await call("GET", "/label-templates", op)).json().templates).toEqual({});
  });
});
