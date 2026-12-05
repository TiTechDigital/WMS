import { describe, expect, it } from "vitest";
import { login, PASSWORD, useApp } from "./helpers.js";

const ctx = useApp();
type M = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (method: M, url: string, cookie: string, payload?: object, headers: Record<string, string> = {}) => ctx.app.inject({ method, url, headers: { cookie, ...headers }, payload });
const dev = (id: string, token: string) => ({ "x-device-id": id, "x-device-token": token });
const sessionCount = async (deviceId: string) => Number((await ctx.db.query("SELECT count(*) AS n FROM sessions WHERE device_id = $1", [deviceId])).rows[0].n);

async function enrolled() {
  const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
  const mk = await call("POST", "/devices", admin, { kind: "handheld", name: `RF-${Math.random().toString(36).slice(2, 7)}` });
  if (mk.statusCode !== 201) throw new Error(`create failed ${mk.statusCode} ${mk.body}`);
  const made = mk.json();
  const op = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
  const en = await call("POST", "/devices/enroll", op, { code: made.enrollmentCode });
  if (en.statusCode !== 200) throw new Error(`enrol failed ${en.statusCode} ${en.body}`);
  const { deviceId, token } = en.json();
  return { admin, op, deviceId: deviceId as string, token: token as string };
}

describe("N1: sessions bound to an enrolled handheld", () => {
  it("the enrolling session works only from its device, on every request", async () => {
    const { op, deviceId, token } = await enrolled();
    expect(await sessionCount(deviceId)).toBe(1);
    expect((await call("GET", "/auth/me", op)).statusCode).toBe(200); // /auth/* stays reachable so the app can show who is signed in
    expect((await call("GET", "/sync", op)).statusCode).toBe(403);                                  // no device credentials
    expect((await call("GET", "/sync", op, undefined, dev(deviceId, "x".repeat(40)))).statusCode).toBe(403); // wrong key
    expect((await call("GET", "/sync", op, undefined, { "x-client": "handheld" })).statusCode).toBe(403);   // x-client is not a credential
    expect((await call("GET", "/sync", op, undefined, dev(deviceId, token))).statusCode).toBe(200);          // /sync still works through its internal sub-requests
  });

  it("a session bound to one device is useless from another enrolled device", async () => {
    const a = await enrolled();
    const made = (await call("POST", "/devices", a.admin, { kind: "handheld", name: "RF-10" })).json();
    const other = (await call("POST", "/devices/enroll", (await login(ctx.app, ctx.world.users.Viewer.email)).cookie, { code: made.enrollmentCode })).json();
    const r = await call("GET", "/sync", a.op, undefined, dev(other.deviceId, other.token));
    expect(r.statusCode).toBe(403);
  });

  it("a normal sign-in from the enrolled handheld is bound to it", async () => {
    const { deviceId, token } = await enrolled();
    const res = await ctx.app.inject({ method: "POST", url: "/auth/login", headers: dev(deviceId, token), payload: { tenant: "acme", email: ctx.world.users.Operator.email, password: PASSWORD } });
    expect(res.statusCode).toBe(200);
    expect(await sessionCount(deviceId)).toBe(2);
    const bad = await ctx.app.inject({ method: "POST", url: "/auth/login", headers: dev(deviceId, "y".repeat(40)), payload: { tenant: "acme", email: ctx.world.users.Operator.email, password: PASSWORD } });
    expect(bad.statusCode).toBe(403);
  });

  it("revoking, re-enrolling and deleting the device end its sessions", async () => {
    const r = await enrolled();
    await call("PATCH", `/devices/${r.deviceId}`, r.admin, { active: false });
    expect(await sessionCount(r.deviceId)).toBe(0);
    expect((await call("GET", "/sync", r.op, undefined, dev(r.deviceId, r.token))).statusCode).toBe(403);
    expect((await call("GET", "/auth/me", r.op)).statusCode).toBe(401);

    const r2 = await enrolled();
    await call("POST", `/devices/${r2.deviceId}/enrollment`, r2.admin);
    expect(await sessionCount(r2.deviceId)).toBe(0);
    expect((await call("GET", "/sync", r2.op, undefined, dev(r2.deviceId, r2.token))).statusCode).toBe(403);

    const r3 = await enrolled();
    await call("DELETE", `/devices/${r3.deviceId}`, r3.admin);
    expect((await ctx.db.query("SELECT 1 FROM sessions WHERE device_id = $1", [r3.deviceId])).rowCount).toBe(0);
    expect((await call("GET", "/sync", r3.op, undefined, dev(r3.deviceId, r3.token))).statusCode).toBe(403);
  });

  it("the Admin's own browser session is not bound and keeps working", async () => {
    const { admin } = await enrolled();
    expect((await call("GET", "/sync", admin)).statusCode).toBe(200);
  });

  it("with the company policy on, an Operator without an enrolled device can do nothing but enrol", async () => {
    const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
    await call("PUT", "/device-policy", admin, { operatorsNeedDevice: true });
    const op = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
    expect((await call("GET", "/sync", op)).statusCode).toBe(403);
    expect((await call("GET", "/device-policy", op)).statusCode).toBe(200);
    expect((await call("GET", "/sync", admin)).statusCode).toBe(200); // Admins are not affected
    const made = (await call("POST", "/devices", admin, { kind: "handheld", name: "RF-11" })).json();
    const { deviceId, token } = (await call("POST", "/devices/enroll", op, { code: made.enrollmentCode })).json();
    expect((await call("GET", "/sync", op, undefined, dev(deviceId, token))).statusCode).toBe(200);
  });

  it("off by default: existing companies see no change for an unbound Operator", async () => {
    const op = (await login(ctx.app, ctx.world.users.Operator.email)).cookie;
    expect((await call("GET", "/sync", op)).statusCode).toBe(200);
  });

  it("a disabled print agent receives no jobs", async () => {
    const admin = (await login(ctx.app, ctx.world.users.Admin.email)).cookie;
    const made = (await call("POST", "/devices", admin, { kind: "agent", name: "Agent" })).json();
    const e = (await ctx.app.inject({ method: "POST", url: "/agent/enroll", payload: { code: made.enrollmentCode } })).json();
    const auth = { authorization: `Bearer ${e.key}` };
    expect((await ctx.app.inject({ method: "GET", url: "/agent/jobs", headers: auth })).statusCode).toBe(200);
    await call("PATCH", `/devices/${made.id}`, admin, { active: false });
    expect((await ctx.app.inject({ method: "GET", url: "/agent/jobs", headers: auth })).statusCode).toBe(403);
  });
});
