import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { createPool } from "../src/db.js";
import { canonicalIPv4, isPrivateHost, parseCidr, refuseServerPrint, resolvePrintPolicy } from "../src/net-policy.js";
import { MAX_ZPL_BYTES, sendToPrinter } from "../src/routes/devices.js";
import { login, resetDb, seedWorld, runtimeDb } from "./helpers.js";

describe("printer address validation", () => {
  it("accepts only canonical RFC 1918 IPv4 literals", () => {
    for (const h of ["10.0.0.5", "192.168.1.50", "172.16.4.2", "172.31.255.1"]) expect(isPrivateHost(h), h).toBe(true);
  });
  it.each([
    "169.254.169.254", "169.254.0.1", "127.0.0.1", "127.1", "0.0.0.0", "100.64.0.1", "100.100.100.200", "168.63.129.16", "8.8.8.8", "224.0.0.1", "255.255.255.255",
    "010.1.1.1", "10.01.1.1", "0x0a.1.1.1", "10.1.1", "10.1.1.1.1", "10.1.1.256", "2130706433", "0177.0.0.1", " 10.0.0.1", "10.0.0.1 ", "10.0.0.1\n",
    "::1", "::ffff:10.0.0.1", "fe80::1", "fd00::1", "[::1]", "localhost", "printer.local", "metadata.google.internal", "evil.example.com", "10.0.0.1.nip.io", "",
  ])("refuses %j", (h) => { expect(isPrivateHost(h)).toBe(false); });
  it("the connection function itself refuses anything but a private literal (no DNS lookup happens)", async () => {
    for (const h of ["169.254.169.254", "localhost", "evil.example.com", "::1", "010.1.1.1"]) await expect(sendToPrinter(h, 9100, "^XA^XZ")).rejects.toThrow(/Refused/);
  });
});

describe("print policy", () => {
  it("is off by default in production and on elsewhere", () => {
    expect(resolvePrintPolicy({ NODE_ENV: "production" }).serverPrinting).toBe(false);
    expect(resolvePrintPolicy({ NODE_ENV: "development" }).serverPrinting).toBe(true);
    expect(resolvePrintPolicy({ NODE_ENV: "test" }).serverPrinting).toBe(true);
  });
  it("in production it needs the explicit switch AND a printer network, and nothing wider than /8", () => {
    expect(() => resolvePrintPolicy({ NODE_ENV: "production", ALLOW_SERVER_PRINTING: "1" })).toThrow(/SERVER_PRINTER_CIDRS/);
    expect(resolvePrintPolicy({ NODE_ENV: "production", ALLOW_SERVER_PRINTING: "1", SERVER_PRINTER_CIDRS: "192.168.50.0/24" }).serverPrinting).toBe(true);
    expect(resolvePrintPolicy({ NODE_ENV: "production", ALLOW_SERVER_PRINTING: "true", SERVER_PRINTER_CIDRS: "192.168.50.0/24" }).serverPrinting).toBe(false); // only "1"
    for (const bad of ["0.0.0.0/0", "10.0.0.0/4", "10.0.0.0", "evil.com/24", "010.0.0.0/8"]) expect(() => resolvePrintPolicy({ ALLOW_SERVER_PRINTING: "1", SERVER_PRINTER_CIDRS: bad }), bad).toThrow();
    expect(parseCidr("192.168.50.0/24")).toBeTruthy();
  });
  it("checks host, port and network before any connection", () => {
    const p = resolvePrintPolicy({ NODE_ENV: "production", ALLOW_SERVER_PRINTING: "1", SERVER_PRINTER_CIDRS: "192.168.50.0/24" });
    expect(refuseServerPrint(p, "192.168.50.20", 9100)).toBeNull();
    expect(refuseServerPrint(p, "192.168.51.20", 9100)).toBe("outside_printer_network");
    expect(refuseServerPrint(p, "10.0.0.5", 9100)).toBe("outside_printer_network");
    expect(refuseServerPrint(p, "169.254.169.254", 9100)).toBe("bad_host");
    expect(refuseServerPrint(p, "192.168.50.20", 5432)).toBe("bad_port");
    expect(refuseServerPrint(p, "192.168.50.20", 6379)).toBe("bad_port");
    expect(refuseServerPrint(resolvePrintPolicy({ NODE_ENV: "production" }), "192.168.50.20", 9100)).toBe("server_printing_disabled");
  });
});

describe("printing routes", () => {
  async function setup(policy: Parameters<typeof resolvePrintPolicy>[0]) {
    const sent: string[] = [];
    const db = createPool();
    const app = buildApp(runtimeDb(), { printerSend: async (host, port) => { sent.push(`${host}:${port}`); }, printPolicy: resolvePrintPolicy(policy) });
    await app.ready();
    await resetDb(db);
    const w = await seedWorld(db);
    const admin = (await login(app, w.users.Admin.email)).cookie;
    const op = (await login(app, w.users.Operator.email)).cookie;
    const call = (method: "POST" | "PATCH", url: string, cookie: string, payload: object) => app.inject({ method, url, headers: { cookie }, payload });
    return { app, db, sent, admin, op, call };
  }

  it("a failed direct print tells the caller nothing about the network, and is audited without the label", async () => {
    const sent: string[] = [];
    const db = createPool();
    const err = Object.assign(new Error("connect ECONNREFUSED 10.9.8.7:9100"), { code: "ECONNREFUSED" });
    const app = buildApp(runtimeDb(), { printerSend: async () => { throw err; }, printPolicy: resolvePrintPolicy({ NODE_ENV: "test" }) });
    await app.ready(); await resetDb(db);
    const w = await seedWorld(db);
    const admin = (await login(app, w.users.Admin.email)).cookie, op = (await login(app, w.users.Operator.email)).cookie;
    const id = (await app.inject({ method: "POST", url: "/devices", headers: { cookie: admin }, payload: { kind: "printer", name: "P-9", host: "10.9.8.7" } })).json().id;
    const r = await app.inject({ method: "POST", url: `/devices/${id}/print`, headers: { cookie: op }, payload: { zpl: "^XA^FDSECRET-LABEL-TEXT^FS^XZ" } });
    expect(r.statusCode).toBe(502);
    expect(r.body).not.toMatch(/ECONNREFUSED|10\.9\.8\.7|9100/);
    const rows = (await db.query("SELECT action, details FROM audit_log WHERE action = 'label.print_failed'")).rows;
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows[0].details)).not.toContain("SECRET-LABEL-TEXT");
    expect(rows[0].details.code).toBe("ECONNREFUSED");
    sent.length = 0;
    await app.close(); await db.end();
  });

  it("refuses an oversized label and audits agent-queued and refused prints", async () => {
    const t = await setup({ NODE_ENV: "production" });
    const agent = (await t.call("POST", "/devices", t.admin, { kind: "agent", name: "AG" })).json();
    const id = (await t.call("POST", "/devices", t.admin, { kind: "printer", name: "P-3", host: "192.168.1.50", agentId: agent.id })).json().id;
    expect((await t.call("POST", `/devices/${id}/print`, t.op, { zpl: "^XA" + "A".repeat(MAX_ZPL_BYTES) + "^XZ" })).statusCode).toBe(400);
    expect((await t.call("POST", `/devices/${id}/print`, t.op, { zpl: "^XA^XZ" })).statusCode).toBe(200);
    const bare = (await t.call("POST", "/devices", t.admin, { kind: "printer", name: "P-4", host: "10.0.0.8" })).json().id;
    expect((await t.call("POST", `/devices/${bare}/print`, t.op, { zpl: "^XA^XZ" })).statusCode).toBe(409);
    const actions = (await t.db.query("SELECT action FROM audit_log WHERE action LIKE 'label.%' ORDER BY id")).rows.map((r) => r.action);
    expect(actions).toEqual(["label.queued", "label.print_refused"]);
    await t.app.close(); await t.db.end();
  });

  it("in production the server never opens a connection to a printer without an agent", async () => {
    const t = await setup({ NODE_ENV: "production" });
    const id = (await t.call("POST", "/devices", t.admin, { kind: "printer", name: "P-1", host: "10.0.0.5" })).json().id;
    const r = await t.call("POST", `/devices/${id}/print`, t.op, { zpl: "^XA^FDx^FS^XZ" });
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("server_printing_disabled");
    expect(t.sent).toEqual([]);
    await t.app.close(); await t.db.end();
  });

  it("in production a printer behind the print agent still works: the label is queued for the agent", async () => {
    const t = await setup({ NODE_ENV: "production" });
    const agent = (await t.call("POST", "/devices", t.admin, { kind: "agent", name: "AGENT" })).json();
    const id = (await t.call("POST", "/devices", t.admin, { kind: "printer", name: "P-2", host: "192.168.1.50", agentId: agent.id })).json().id;
    const r = await t.call("POST", `/devices/${id}/print`, t.op, { zpl: "^XA^FDx^FS^XZ" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ ok: true, queued: true });
    expect(t.sent).toEqual([]);
    await t.app.close(); await t.db.end();
  });

  it("registering or moving a printer to a forbidden address is refused", async () => {
    const t = await setup({ NODE_ENV: "test" });
    for (const host of ["169.254.169.254", "127.0.0.1", "localhost", "010.1.1.1", "8.8.8.8", "::1"]) {
      expect((await t.call("POST", "/devices", t.admin, { kind: "printer", name: "bad", host })).statusCode, host).toBe(400);
    }
    const id = (await t.call("POST", "/devices", t.admin, { kind: "printer", name: "ok", host: "10.0.0.5" })).json().id;
    expect((await t.call("PATCH", `/devices/${id}`, t.admin, { host: "169.254.169.254" })).statusCode).toBe(400);
    await t.app.close(); await t.db.end();
  });

  it("with the switch on, only the listed network and printer ports are reachable", async () => {
    const t = await setup({ NODE_ENV: "production", ALLOW_SERVER_PRINTING: "1", SERVER_PRINTER_CIDRS: "192.168.50.0/24" });
    const mk = async (host: string, port?: number) => (await t.call("POST", "/devices", t.admin, { kind: "printer", name: `p-${host}-${port}`, host, ...(port ? { port } : {}) })).json().id as string;
    const print = (id: string) => t.call("POST", `/devices/${id}/print`, t.op, { zpl: "^XA^XZ" });
    expect((await print(await mk("192.168.50.20"))).statusCode).toBe(200);
    expect((await print(await mk("10.0.0.7"))).json().error).toBe("outside_printer_network");
    expect((await print(await mk("192.168.50.21", 5432))).json().error).toBe("bad_port");
    expect(t.sent).toEqual(["192.168.50.20:9100"]);
    await t.app.close(); await t.db.end();
  });
});
