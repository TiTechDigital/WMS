import type { Db, Tx } from "../db.js";
import { audit } from "../audit.js";
import { evaluate, refusal, type Facts, type WorkflowDef, type WorkflowEvent } from "@/lib/domain/workflow";
import type { AppRole } from "@/lib/domain/permissions";
import { HttpError } from "../errors.js";

export async function loadWorkflows(db: Db | Tx, tenantId: string, event?: WorkflowEvent): Promise<WorkflowDef[]> {
  const { rows } = await db.query(`SELECT id, name, event, active, conditions, action FROM workflows WHERE tenant_id = $1 ${event ? "AND event = $2 AND active" : ""} ORDER BY name`, event ? [tenantId, event] : [tenantId]);
  return rows as WorkflowDef[];
}

/** Run the company's workflows for an action. Throws 403 when one blocks it or asks for a higher role; flags go to the audit log. */
export async function enforceWorkflows(tx: Tx, u: { tenantId: string; id: string; role: AppRole }, event: WorkflowEvent, facts: Facts, entity: string) {
  const out = evaluate(await loadWorkflows(tx, u.tenantId, event), event, facts);
  const why = refusal(out, u.role);
  if (why) throw new HttpError(403, "workflow_refused", why);
  for (const f of out.flags) await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "workflow.flagged", entity, details: { workflow: f.workflow, label: f.label, event } });
  return out;
}
