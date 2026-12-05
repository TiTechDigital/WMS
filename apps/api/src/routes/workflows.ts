import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requirePermission } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { loadWorkflows } from "../services/workflow.js";
import { EVENT_KEYS, evaluate, refusal, validateWorkflow, WORKFLOW_EVENTS, OPS, type Action, type Condition, type WorkflowEvent } from "@/lib/domain/workflow";
import { ROLES } from "@/lib/domain/permissions";

const Id = z.string().uuid();
const Cond = z.object({ field: z.string().max(40), op: z.enum(OPS), value: z.union([z.string().max(120), z.number(), z.array(z.union([z.string().max(120), z.number()])).max(50)]) });
const Act = z.discriminatedUnion("type", [
  z.object({ type: z.literal("require_role"), role: z.enum(ROLES) }),
  z.object({ type: z.literal("block"), message: z.string().trim().max(200) }),
  z.object({ type: z.literal("flag"), label: z.string().trim().max(120) }),
]);
const Body = z.object({ name: z.string().trim().min(1).max(80), event: z.enum(EVENT_KEYS as [WorkflowEvent, ...WorkflowEvent[]]), active: z.boolean().default(true), conditions: z.array(Cond).max(10).default([]), action: Act }).strict();

export function workflowRoutes(app: FastifyInstance, db: Db) {
  const check = (b: z.infer<typeof Body>) => {
    const problems = validateWorkflow({ name: b.name, event: b.event, conditions: b.conditions as Condition[], action: b.action as Action });
    if (problems.length) throw new HttpError(422, "invalid_workflow", problems.join(" "));
  };

  app.get("/workflows", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { workflows: await loadWorkflows(db, u.tenantId), events: Object.fromEntries(EVENT_KEYS.map((k) => [k, { label: WORKFLOW_EVENTS[k].label, fields: WORKFLOW_EVENTS[k].fields }])) };
  });

  app.post("/workflows", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = Body.parse(req.body);
    check(b);
    try {
      const r = await db.query("INSERT INTO workflows(tenant_id, name, event, active, conditions, action, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id", [u.tenantId, b.name, b.event, b.active, JSON.stringify(b.conditions), JSON.stringify(b.action), u.id]);
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "workflow.created", entity: b.name, details: { event: b.event } });
      return reply.code(201).send({ id: r.rows[0].id });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw conflict("name_taken", "A workflow with that name already exists.");
      throw e;
    }
  });

  app.put("/workflows/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Body.parse(req.body);
    check(b);
    try {
      const r = await db.query("UPDATE workflows SET name=$3, event=$4, active=$5, conditions=$6, action=$7 WHERE id=$1 AND tenant_id=$2", [id, u.tenantId, b.name, b.event, b.active, JSON.stringify(b.conditions), JSON.stringify(b.action)]);
      if (!r.rowCount) throw notFound("Workflow");
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw conflict("name_taken", "A workflow with that name already exists.");
      throw e;
    }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "workflow.updated", entity: b.name, details: { event: b.event, active: b.active } });
    return { ok: true };
  });

  app.delete("/workflows/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    if (!(await db.query("DELETE FROM workflows WHERE id=$1 AND tenant_id=$2", [id, u.tenantId])).rowCount) throw notFound("Workflow");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "workflow.removed", entity: id, details: {} });
    return { ok: true };
  });

  /** Try the saved workflows against made-up facts and a role, without doing anything. */
  app.post("/workflows/test", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const b = z.object({ event: z.enum(EVENT_KEYS as [WorkflowEvent, ...WorkflowEvent[]]), facts: z.record(z.string(), z.union([z.string(), z.number()])), role: z.enum(ROLES).default("Operator") }).parse(req.body);
    const out = evaluate(await loadWorkflows(db, u.tenantId, b.event), b.event, b.facts);
    return { ...out, refused: refusal(out, b.role) };
  });
}
