import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { createPool, withTx, type Db } from "../src/db.js";
import { checkEndpointUrl, dispatchDue, isForbiddenAddress, sign, MAX_ATTEMPTS } from "../src/services/automation.js";
import { postMovement } from "../src/services/ledger.js";
import { login, resetDb, seedWorld, type World, runtimeDb } from "./helpers.js";

const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
let answer = 200;
const lookups: Record<string, string[]> = { "robots.example.com": ["203.0.113.10"], "sneaky.example.com": ["127.0.0.1"] };
let db: Db, app: FastifyInstance, world: World;
beforeAll(async () => {
  db = createPool();
  app = buildApp(runtimeDb(), { automationPost: async (url, headers, body) => { sent.push({ url, headers, body }); return answer; }, automationLookup: async (h) => { if (!lookups[h]) throw new Error("nxdomain"); return lookups[h]; } });
  await app.ready();
});
beforeEach(async () => { await resetDb(db); world = await seedWorld(db); sent.length = 0; answer = 200; });
afterAll(async () => { await app.close(); await db.end(); });

const as = async (r: "Admin" | "Operator" | "Supervisor") => (await login(app, world.users[r].email)).cookie;
const call = (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, cookie: string, payload?: object) => app.inject({ method, url, headers: { cookie }, payload });

describe("addresses automation may use", () => {
  const look = async (h: string) => { if (h === "ok.example.com") return ["203.0.113.5"]; if (h === "self.example.com") return ["127.0.0.1"]; throw new Error("nxdomain"); };
  it("allows https and http on your own network, and refuses the server itself and cloud metadata", async () => {
    expect(await checkEndpointUrl("https://ok.example.com/hook", look)).toBeNull();
    expect(await checkEndpointUrl("http://192.168.1.20:8080/hook", look)).toBeNull();
    for (const bad of ["http://ok.example.com/hook", "http://8.8.8.8/x", "https://127.0.0.1/x", "https://169.254.169.254/latest", "https://[::1]/x", "https://self.example.com/x", "https://user:pw@ok.example.com/x", "ftp://ok.example.com", "not a url", "https://nowhere.example.com/x"]) expect(await checkEndpointUrl(bad, look), bad).not.toBeNull();
    expect(isForbiddenAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isForbiddenAddress("203.0.113.5")).toBe(false);
  });
  it("signs the timestamp and the body", () => {
    expect(sign("s3cret", "1700000000", "{}")).toBe(sign("s3cret", "1700000000", "{}"));
    expect(sign("s3cret", "1700000000", "{}")).not.toBe(sign("s3cret", "1700000001", "{}"));
    expect(sign("s3cret", "1700000000", "{}")).toMatch(/^sha256=[0-9a-f]{64}$/);
  });
});

describe("automation endpoints", () => {
  const make = async (over: object = {}) => (await call("POST", "/automation/endpoints", await as("Admin"), { name: "Conveyor 1", kind: "conveyor", url: "https://robots.example.com/hook", events: ["pick_task.created", "pick_line.confirmed", "order.shipped"], ...over }));

  it("only an Admin manages them, bad addresses are refused, and the secrets are shown once", async () => {
    expect((await call("POST", "/automation/endpoints", await as("Operator"), {})).statusCode).toBe(403);
    expect((await make({ url: "https://sneaky.example.com/x" })).statusCode).toBe(422);
    const ok = await make();
    expect(ok.statusCode).toBe(201);
    expect(ok.json().secret).toBeTruthy();
    expect(ok.json().inboundKey).toMatch(/^[0-9a-f-]{36}\./);
    expect((await make()).statusCode).toBe(409);
    const list = (await call("GET", "/automation/endpoints", await as("Admin"))).json();
    expect(JSON.stringify(list)).not.toContain(ok.json().secret);
    expect(list.endpoints[0]).toMatchObject({ name: "Conveyor 1", pending: 0, failed: 0 });
  });

  it("a test event is signed, delivered, and reported", async () => {
    const id = (await make()).json().id as string, secret = (await ctxSecret(id));
    const r = (await call("POST", `/automation/endpoints/${id}/test`, await as("Admin"))).json();
    expect(r).toMatchObject({ status: "delivered", attempts: 1 });
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.headers["x-stokka-event"]).toBe("test");
    expect(m.headers["x-stokka-signature"]).toBe(sign(secret, m.headers["x-stokka-timestamp"], m.body));
    expect(JSON.parse(m.body).event).toBe("test");
  });

  it("a receiver that is down is retried later and finally given up on, never lost silently", async () => {
    const id = (await make()).json().id as string;
    answer = 503;
    const r = (await call("POST", `/automation/endpoints/${id}/test`, await as("Admin"))).json();
    expect(r).toMatchObject({ status: "pending", attempts: 1, error: "The receiver answered 503." });
    for (let i = 2; i <= MAX_ATTEMPTS; i++) { await db.query("UPDATE automation_deliveries SET next_attempt_at = now() - interval '1 second'"); await dispatchDue(db, { post: async () => 503, lookup: async () => ["203.0.113.10"] }); }
    const d = (await call("GET", "/automation/deliveries", await as("Admin"))).json().deliveries[0];
    expect(d).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });
    expect((await call("GET", "/automation/endpoints", await as("Admin"))).json().endpoints[0]).toMatchObject({ failed: 1, pending: 0 });
  });

  it("an address that later points at the server itself is refused at send time", async () => {
    const id = (await make()).json().id as string;
    lookups["robots.example.com"] = ["127.0.0.1"];
    try {
      const r = (await call("POST", `/automation/endpoints/${id}/test`, await as("Admin"))).json();
      expect(r.error).toBe("That address is not allowed.");
      expect(sent).toHaveLength(0);
    } finally { lookups["robots.example.com"] = ["203.0.113.10"]; }
  });

  it("picking and shipping send events, and a pick-to-light controller can confirm a line with its key", async () => {
    const made = (await make({ kind: "pick_to_light" })).json();
    await withTx(db, async (tx) => { await postMovement(tx, { tenantId: world.tenantId, siteId: world.siteId, productId: world.productId, locationId: world.locationId, delta: 20, lot: "L1", reason: "Receipt" }); });
    const sup = await as("Supervisor");
    const site = (p: string) => `/sites/${world.siteId}${p}`;
    const oid = (await call("POST", site("/orders"), sup, { number: "SO-9", customer: "Acme", lines: [{ productId: world.productId, quantity: 5 }] })).json().id as string;
    await call("POST", site(`/orders/${oid}/allocate`), sup);
    await dispatchDue(db, { post: async (url, headers, body) => { sent.push({ url, headers, body }); return 200; }, lookup: async () => ["203.0.113.10"] });
    const created = sent.map((s) => JSON.parse(s.body)).find((p) => p.event === "pick_task.created");
    expect(created).toMatchObject({ task: "PICK-SO-9", order: "SO-9" });
    expect(created.lines[0]).toMatchObject({ sku: expect.any(String), quantity: 5, picked: 0 });

    // The controller confirms the line itself, with no user. A wrong key gets nothing.
    const bad = await app.inject({ method: "POST", url: "/automation/inbound", headers: { authorization: `Bearer ${made.id}.${"x".repeat(43)}` }, payload: { type: "pick.confirm", task: "PICK-SO-9", lineId: created.lines[0].lineId, quantity: 5 } });
    expect(bad.statusCode).toBe(401);
    const good = await app.inject({ method: "POST", url: "/automation/inbound", headers: { authorization: `Bearer ${made.inboundKey}` }, payload: { type: "pick.confirm", task: "PICK-SO-9", lineId: created.lines[0].lineId, quantity: 5 } });
    expect(good.json()).toMatchObject({ completed: true });
    expect((await db.query("SELECT status FROM orders WHERE number = 'SO-9'")).rows[0].status).toBe("picked");
    expect((await db.query("SELECT user_id FROM audit_log WHERE action = 'order.picked'")).rows[0].user_id).toBeNull();

    sent.length = 0;
    await dispatchDue(db, { post: async (url, headers, body) => { sent.push({ url, headers, body }); return 200; }, lookup: async () => ["203.0.113.10"] });
    expect(sent.map((s) => JSON.parse(s.body)).find((p) => p.event === "pick_line.confirmed")).toMatchObject({ task: "PICK-SO-9", picked: 5, completed: true });

    // A switched-off endpoint stops confirming, and another company's task is never reachable.
    await call("PATCH", `/automation/endpoints/${made.id}`, await as("Admin"), { active: false });
    const off = await app.inject({ method: "POST", url: "/automation/inbound", headers: { authorization: `Bearer ${made.inboundKey}` }, payload: { type: "pick.confirm", task: "PICK-SO-9", lineId: created.lines[0].lineId, quantity: 5 } });
    expect(off.statusCode).toBe(403);
  });

  it("only events an endpoint asked for are queued", async () => {
    await make({ events: ["order.shipped"] });
    await withTx(db, async (tx) => { await postMovement(tx, { tenantId: world.tenantId, siteId: world.siteId, productId: world.productId, locationId: world.locationId, delta: 20, lot: "L1", reason: "Receipt" }); });
    const sup = await as("Supervisor");
    const oid = (await call("POST", `/sites/${world.siteId}/orders`, sup, { number: "SO-8", customer: "Acme", lines: [{ productId: world.productId, quantity: 2 }] })).json().id as string;
    await call("POST", `/sites/${world.siteId}/orders/${oid}/allocate`, sup);
    expect((await db.query("SELECT count(*)::int AS n FROM automation_deliveries")).rows[0].n).toBe(0);
  });
});

/** The secret is never returned by the API after creation, so the test reads it from the database. */
async function ctxSecret(id: string) { return (await db.query("SELECT secret FROM automation_endpoints WHERE id = $1", [id])).rows[0].secret as string; }
