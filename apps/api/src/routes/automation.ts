import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { runAsTenant, withTx, type Db } from "../db.js";
import { audit } from "../audit.js";
import { requirePermission } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { checkEndpointUrl, dispatchDue, EVENTS, sign as _sign, type Post } from "../services/automation.js";
import { confirmLine } from "./pick-tasks.js";

void _sign;
const Id = z.string().uuid();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const Kind = z.enum(["conveyor", "robot", "pick_to_light", "generic"]);
const Events = z.array(z.enum(EVENTS.filter((e) => e !== "test") as [string, ...string[]])).max(10);
const COLS = `e.id, e.name, e.kind, e.url, e.events, e.active, e.created_at AS "createdAt",
  (SELECT count(*)::int FROM automation_deliveries d WHERE d.endpoint_id = e.id AND d.status = 'pending') AS pending,
  (SELECT count(*)::int FROM automation_deliveries d WHERE d.endpoint_id = e.id AND d.status = 'failed') AS failed`;

export function automationRoutes(app: FastifyInstance, db: Db, opts: { post?: Post; lookup?: (h: string) => Promise<string[]> } = {}) {
  const urlProblem = async (url: string) => { const p = await checkEndpointUrl(url, opts.lookup); if (p) throw new HttpError(422, "bad_url", p); };

  app.get("/automation/endpoints", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { endpoints: (await db.query(`SELECT ${COLS} FROM automation_endpoints e WHERE e.tenant_id = $1 ORDER BY e.name`, [u.tenantId])).rows, events: EVENTS.filter((e) => e !== "test") };
  });

  /** The signing secret and the key the controller uses to confirm picks are shown once, here, and never again. */
  app.post("/automation/endpoints", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = z.object({ name: z.string().trim().min(1).max(80), kind: Kind, url: z.string().trim().max(500), events: Events }).strict().parse(req.body);
    await urlProblem(b.url);
    const secret = randomBytes(32).toString("base64url"), key = randomBytes(32).toString("base64url");
    try {
      const id = (await db.query("INSERT INTO automation_endpoints(tenant_id, name, kind, url, secret, inbound_key_hash, events, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id", [u.tenantId, b.name, b.kind, b.url, secret, sha(key), b.events, u.id])).rows[0].id as string;
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "automation.endpoint.created", entity: b.name, details: { kind: b.kind } });
      return reply.code(201).send({ id, secret, inboundKey: `${id}.${key}` });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw conflict("name_taken", "An endpoint with that name already exists.");
      throw e;
    }
  });

  app.patch("/automation/endpoints/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = z.object({ name: z.string().trim().min(1).max(80), url: z.string().trim().max(500), events: Events, active: z.boolean() }).partial().strict().parse(req.body);
    if (b.url) await urlProblem(b.url);
    const r = await db.query("UPDATE automation_endpoints SET name = COALESCE($3, name), url = COALESCE($4, url), events = COALESCE($5, events), active = COALESCE($6, active) WHERE id = $1 AND tenant_id = $2", [id, u.tenantId, b.name ?? null, b.url ?? null, b.events ?? null, b.active ?? null]);
    if (!r.rowCount) throw notFound("Endpoint");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "automation.endpoint.updated", entity: id, details: {} });
    return { ok: true };
  });

  app.delete("/automation/endpoints/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    if (!(await db.query("DELETE FROM automation_endpoints WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rowCount) throw notFound("Endpoint");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "automation.endpoint.removed", entity: id, details: {} });
    return { ok: true };
  });

  /** Sends one test event to this endpoint now and reports what happened. */
  app.post("/automation/endpoints/:id/test", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const e = (await db.query("SELECT id FROM automation_endpoints WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!e) throw notFound("Endpoint");
    const d = (await db.query("INSERT INTO automation_deliveries(tenant_id, endpoint_id, event, payload) VALUES ($1,$2,'test',$3::jsonb) RETURNING id", [u.tenantId, id, JSON.stringify({ event: "test", at: new Date().toISOString() })])).rows[0].id as string;
    await dispatchDue(db, { post: opts.post, lookup: opts.lookup, limit: 50 });
    const r = (await db.query("SELECT status, attempts, last_error AS error FROM automation_deliveries WHERE id = $1", [d])).rows[0];
    return r;
  });

  /** Sends a failed (or any past) delivery again, as a new queued delivery with the same payload. */
  app.post("/automation/deliveries/:id/replay", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("INSERT INTO automation_deliveries(tenant_id, endpoint_id, event, payload) SELECT tenant_id, endpoint_id, event, payload FROM automation_deliveries WHERE id = $1 AND tenant_id = $2 RETURNING id", [id, u.tenantId]);
    if (!r.rowCount) throw notFound("Delivery");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "automation.delivery.replayed", entity: id, details: {} });
    return { id: r.rows[0].id };
  });

  /** A new signing secret, shown once; the old one stops working at once. */
  app.post("/automation/endpoints/:id/rotate-secret", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const secret = randomBytes(32).toString("base64url");
    if (!(await db.query("UPDATE automation_endpoints SET secret = $3 WHERE id = $1 AND tenant_id = $2", [id, u.tenantId, secret])).rowCount) throw notFound("Endpoint");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "automation.endpoint.secret_rotated", entity: id, details: {} });
    return { secret };
  });

  app.get("/automation/deliveries", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { deliveries: (await db.query(`SELECT d.id, e.name AS endpoint, d.event, d.status, d.attempts, d.last_error AS error, d.created_at AS "createdAt", d.delivered_at AS "deliveredAt" FROM automation_deliveries d JOIN automation_endpoints e ON e.id = d.endpoint_id WHERE d.tenant_id = $1 ORDER BY d.created_at DESC LIMIT 50`, [u.tenantId])).rows };
  });

  /**
   * A pick-to-light controller or robot reports that a line was picked. It has no user: it proves itself with the key given
   * when the endpoint was created, and may only confirm picks of its own company.
   */
  app.post("/automation/inbound", async (req) => {
    const m = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,100})$/.exec(String(req.headers.authorization ?? ""));
    const e = m ? (await db.query("SELECT * FROM auth_automation_endpoint($1)", [m[1]])).rows[0] : null;
    const given = Buffer.from(sha(m?.[2] ?? "")), have = Buffer.from(e?.inbound_key_hash ?? "");
    if (!e || given.length !== have.length || !timingSafeEqual(given, have)) throw new HttpError(401, "bad_key", "The endpoint key is not valid.");
    if (!e.active) throw new HttpError(403, "endpoint_off", "This endpoint is switched off.");
    return runAsTenant(e.tenant_id, async () => {
    const b = z.object({ type: z.literal("pick.confirm"), task: z.string().min(1).max(60), lineId: Id, quantity: z.number().int().min(0).max(10_000_000) }).strict().parse(req.body);
    const t = (await db.query("SELECT id, site_id FROM pick_tasks WHERE number = $1 AND tenant_id = $2", [b.task, e.tenant_id])).rows[0];
    if (!t) throw notFound("Pick task");
    const out = await withTx(db, (tx) => confirmLine(tx, { tenantId: e.tenant_id, userId: null, siteId: t.site_id, taskId: t.id, lineId: b.lineId, quantity: b.quantity }));
    return out;
    });
  });
}
