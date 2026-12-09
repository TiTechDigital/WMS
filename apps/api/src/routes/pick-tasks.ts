import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireSite } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { emit } from "../services/automation.js";

const Id = z.string().uuid();
const Site = z.object({ siteId: Id });
const Task = Site.extend({ id: Id });

export interface ConfirmInput { tenantId: string; userId: string | null; siteId: string; taskId: string; lineId: string; quantity: number; shortReason?: string; /** Set by the wave code, which is the way to pick an order that belongs to a put-wall wave. */ fromWave?: boolean }
/** Sets how much of a pick line has been picked; the last line picks the order. Used by people at a handheld and by automation. */
export async function confirmLine(tx: Db | Tx, c: ConfirmInput): Promise<{ completed: boolean }> {
  const t = (await tx.query("SELECT t.number, t.status, t.order_id, (SELECT kind FROM pick_waves w WHERE w.id = t.wave_id) AS wkind, o.status AS ostatus, o.number AS onumber FROM pick_tasks t JOIN orders o ON o.id = t.order_id WHERE t.id = $1 AND t.tenant_id = $2 AND t.site_id = $3 FOR UPDATE OF t, o", [c.taskId, c.tenantId, c.siteId])).rows[0];
  if (!t) throw notFound("Pick task");
  if (t.status === "completed" || t.ostatus !== "allocated") throw conflict("wrong_status", "This task can no longer be picked.");
  if (t.wkind === "putwall" && !c.fromWave) throw conflict("in_put_wall_wave", "This order is in a put-wall wave. Pick it from the wave.");
  const r = await tx.query("UPDATE reservations SET picked_qty = LEAST(quantity, $2) WHERE id = $1 AND order_line_id IN (SELECT id FROM order_lines WHERE order_id = $3) RETURNING id", [c.lineId, c.quantity, t.order_id]);
  if (!r.rowCount) throw notFound("Pick line");
  if (c.shortReason) await audit(tx, { tenantId: c.tenantId, userId: c.userId, action: "pick.short", entity: t.onumber, details: { task: t.number, line: c.lineId, picked: c.quantity, reason: c.shortReason } });
  const open = (await tx.query("SELECT count(*)::int AS n FROM reservations r JOIN order_lines l ON l.id = r.order_line_id WHERE l.order_id = $1 AND r.picked_qty < r.quantity", [t.order_id])).rows[0].n as number;
  if (open === 0) {
    await tx.query("UPDATE reservations SET picked = true WHERE order_line_id IN (SELECT id FROM order_lines WHERE order_id = $1)", [t.order_id]);
    await tx.query("UPDATE orders SET status = 'picked' WHERE id = $1", [t.order_id]);
    await tx.query("UPDATE pick_tasks SET status = 'completed', started_at = coalesce(started_at, now()) WHERE id = $1", [c.taskId]);
    await audit(tx, { tenantId: c.tenantId, userId: c.userId, action: "order.picked", entity: t.onumber, details: { task: t.number } });
  } else {
    await tx.query("UPDATE pick_tasks SET status = 'in_progress', started_at = coalesce(started_at, now()) WHERE id = $1", [c.taskId]);
  }
  await emit(tx, c.tenantId, "pick_line.confirmed", { task: t.number, order: t.onumber, lineId: c.lineId, picked: c.quantity, completed: open === 0 });
  return { completed: open === 0 };
}

export function pickTaskRoutes(app: FastifyInstance, db: Db) {
  app.get("/sites/:siteId/pick-tasks", async (req) => {
    const u = requireAuth(req);
    const { siteId } = Site.parse(req.params);
    requireSite(u, siteId);
    const { rows } = await db.query(
      `SELECT t.id, t.number, t.status, t.assignee_key AS "assigneeKey", t.assignee_name AS "assigneeName", t.cart, t.created_at AS "createdAt", t.started_at AS "startedAt",
              o.number AS "orderNumber", o.customer,
              coalesce((SELECT json_agg(json_build_object('id', r.id, 'sku', p.sku, 'name', p.name, 'uom', p.uom, 'location', lo.code, 'quantity', r.quantity, 'picked', r.picked_qty) ORDER BY lo.code, p.sku, r.id)
                FROM reservations r JOIN order_lines l ON l.id = r.order_line_id JOIN inventory i ON i.id = r.inventory_id JOIN products p ON p.id = i.product_id JOIN locations lo ON lo.id = i.location_id
               WHERE l.order_id = t.order_id), '[]'::json) AS lines
         FROM pick_tasks t JOIN orders o ON o.id = t.order_id WHERE t.tenant_id = $1 AND t.site_id = $2 ORDER BY t.created_at DESC, t.number DESC LIMIT 500`, [u.tenantId, siteId]);
    return { tasks: rows };
  });

  app.post("/sites/:siteId/pick-tasks/:id/assign", async (req) => {
    const u = requirePermission(req, "order.release");
    const { siteId, id } = Task.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ key: z.string().min(1).max(80), name: z.string().trim().min(1).max(200) }).parse(req.body);
    const r = await db.query("UPDATE pick_tasks SET assignee_key = $4, assignee_name = $5 WHERE id = $1 AND tenant_id = $2 AND site_id = $3 AND status <> 'completed' RETURNING number", [id, u.tenantId, siteId, b.key, b.name]);
    if (!r.rowCount) throw notFound("Pick task");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "pick_task.assigned", entity: r.rows[0].number, details: { to: b.name } });
    return { ok: true };
  });

  /** A picker takes an open task for themselves, or confirms one already theirs. Someone else's task is refused. */
  app.post("/sites/:siteId/pick-tasks/:id/claim", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Task.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ key: z.string().min(1).max(80), name: z.string().trim().min(1).max(200) }).parse(req.body);
    const r = await db.query("UPDATE pick_tasks SET assignee_key = $4, assignee_name = $5 WHERE id = $1 AND tenant_id = $2 AND site_id = $3 AND status <> 'completed' AND (assignee_key IS NULL OR assignee_key = $4) RETURNING number", [id, u.tenantId, siteId, b.key, b.name]);
    if (!r.rowCount) {
      if (!(await db.query("SELECT 1 FROM pick_tasks WHERE id = $1 AND tenant_id = $2 AND site_id = $3", [id, u.tenantId, siteId])).rowCount) throw notFound("Pick task");
      throw conflict("task_taken", "Someone else has this task.");
    }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "pick_task.claimed", entity: r.rows[0].number, details: { by: b.name } });
    return { ok: true };
  });

  app.post("/sites/:siteId/pick-tasks/:id/status", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Task.parse(req.params);
    requireSite(u, siteId);
    const { status } = z.object({ status: z.enum(["in_progress", "paused"]) }).parse(req.body);
    return withTx(db, async (tx) => {
      const t = (await tx.query("SELECT number, status, cart FROM pick_tasks WHERE id = $1 AND tenant_id = $2 AND site_id = $3 FOR UPDATE", [id, u.tenantId, siteId])).rows[0];
      if (!t) throw notFound("Pick task");
      if (t.status === "completed") throw conflict("wrong_status", "The task is already completed.");
      if (status === "paused" && t.status !== "in_progress") throw conflict("wrong_status", "Only a task in progress can be paused.");
      const cart = t.cart ?? `CART-${10 + (Number(String(t.number).replace(/\D/g, "").slice(-2)) % 20)}`;
      await tx.query("UPDATE pick_tasks SET status = $2, started_at = coalesce(started_at, CASE WHEN $2 = 'in_progress' THEN now() END), cart = CASE WHEN $2 = 'in_progress' THEN $3 ELSE cart END WHERE id = $1", [id, status, cart]);
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action: `pick_task.${status}`, entity: t.number });
      return { status };
    });
  });

  /** Record how many units were taken for one line. When every line is complete, the task completes and the order is picked. */
  app.post("/sites/:siteId/pick-tasks/:id/confirm", async (req) => {
    const u = requirePermission(req, "pick.execute");
    const { siteId, id } = Task.parse(req.params);
    requireSite(u, siteId);
    const b = z.object({ lineId: Id, quantity: z.number().int().min(0).max(10_000_000), shortReason: z.enum(["not_found", "damaged", "location_empty", "other"]).optional() }).parse(req.body);
    return withTx(db, (tx) => confirmLine(tx, { tenantId: u.tenantId, userId: u.id, siteId, taskId: id, lineId: b.lineId, quantity: b.quantity, shortReason: b.shortReason }));
  });
}
