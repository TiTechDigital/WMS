import { ROLES, roleRank, type AppRole } from "./permissions";

/**
 * Company workflows: "when this happens and these conditions hold, then require a role, block it, or flag it".
 * The server runs them on the actions below, so they cannot be skipped from the browser.
 */

export const WORKFLOW_EVENTS = {
  "adjustment.request": { label: "A stock adjustment is requested", fields: { units: "number", value: "number", kind: "text", reason: "text" } },
  "adjustment.approve": { label: "A stock adjustment is approved", fields: { units: "number", value: "number", kind: "text", reason: "text" } },
  "order.allocate": { label: "An order is released for picking", fields: { units: "number", value: "number", lines: "number", customer: "text", priority: "text" } },
  "order.ship": { label: "An order is shipped", fields: { units: "number", value: "number", lines: "number", customer: "text", priority: "text" } },
} as const;
export type WorkflowEvent = keyof typeof WORKFLOW_EVENTS;
export const EVENT_KEYS = Object.keys(WORKFLOW_EVENTS) as WorkflowEvent[];

export const OPS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "in"] as const;
export type Op = (typeof OPS)[number];
export interface Condition { field: string; op: Op; value: string | number | (string | number)[] }
export type Action =
  | { type: "require_role"; role: AppRole }
  | { type: "block"; message: string }
  | { type: "flag"; label: string };
export interface WorkflowDef { id: string; name: string; event: WorkflowEvent; active: boolean; conditions: Condition[]; action: Action }
export type Facts = Record<string, string | number>;

const NUMERIC_OPS: Op[] = ["eq", "neq", "gt", "gte", "lt", "lte"];
const TEXT_OPS: Op[] = ["eq", "neq", "contains", "in"];

/** Every problem with a workflow, in plain words. Empty means it is usable. */
export function validateWorkflow(w: Pick<WorkflowDef, "name" | "event" | "conditions" | "action">): string[] {
  const out: string[] = [];
  if (!w.name.trim()) out.push("Give the workflow a name.");
  const ev = WORKFLOW_EVENTS[w.event];
  if (!ev) return [...out, "Choose what the workflow applies to."];
  const fields = ev.fields as Record<string, "number" | "text">;
  w.conditions.forEach((c, i) => {
    const kind = fields[c.field];
    if (!kind) return void out.push(`Condition ${i + 1}: "${c.field}" is not known for this event.`);
    if (!(kind === "number" ? NUMERIC_OPS : TEXT_OPS).includes(c.op)) return void out.push(`Condition ${i + 1}: "${c.op}" does not work on ${kind} fields.`);
    if (c.op === "in") { if (!Array.isArray(c.value) || c.value.length === 0) out.push(`Condition ${i + 1}: list at least one value.`); return; }
    if (kind === "number" && (typeof c.value !== "number" || !Number.isFinite(c.value))) out.push(`Condition ${i + 1}: enter a number.`);
    if (kind === "text" && (typeof c.value !== "string" || c.value === "")) out.push(`Condition ${i + 1}: enter some text.`);
  });
  if (w.action.type === "require_role" && !ROLES.includes(w.action.role)) out.push("Choose a role.");
  if (w.action.type === "block" && !w.action.message.trim()) out.push("Say why it is blocked.");
  if (w.action.type === "flag" && !w.action.label.trim()) out.push("Give the flag a label.");
  return out;
}

export function matches(c: Condition, facts: Facts): boolean {
  const have = facts[c.field];
  if (have === undefined) return false;
  switch (c.op) {
    case "eq": return typeof have === "string" ? String(c.value).toLowerCase() === have.toLowerCase() : have === c.value;
    case "neq": return typeof have === "string" ? String(c.value).toLowerCase() !== have.toLowerCase() : have !== c.value;
    case "gt": return Number(have) > Number(c.value);
    case "gte": return Number(have) >= Number(c.value);
    case "lt": return Number(have) < Number(c.value);
    case "lte": return Number(have) <= Number(c.value);
    case "contains": return String(have).toLowerCase().includes(String(c.value).toLowerCase());
    case "in": return Array.isArray(c.value) && c.value.some((v) => String(v).toLowerCase() === String(have).toLowerCase());
  }
}

export interface Outcome {
  blocked: { workflow: string; message: string }[];
  /** Highest role asked for by any matching workflow, and the one that asked. */
  requiredRole?: { role: AppRole; workflow: string };
  flags: { workflow: string; label: string }[];
  matched: string[];
}

/** Run every active workflow for the event. All conditions of one workflow must hold (an empty list always holds). */
export function evaluate(workflows: WorkflowDef[], event: WorkflowEvent, facts: Facts): Outcome {
  const out: Outcome = { blocked: [], flags: [], matched: [] };
  for (const w of workflows) {
    if (!w.active || w.event !== event || !w.conditions.every((c) => matches(c, facts))) continue;
    out.matched.push(w.name);
    if (w.action.type === "block") out.blocked.push({ workflow: w.name, message: w.action.message });
    else if (w.action.type === "flag") out.flags.push({ workflow: w.name, label: w.action.label });
    else if (!out.requiredRole || roleRank(w.action.role) > roleRank(out.requiredRole.role)) out.requiredRole = { role: w.action.role, workflow: w.name };
  }
  return out;
}

/** The first reason the person may not go ahead, or null. Blocks come first, then a missing role. */
export function refusal(o: Outcome, actorRole: AppRole): string | null {
  if (o.blocked.length) return `${o.blocked[0].message} (workflow: ${o.blocked[0].workflow})`;
  if (o.requiredRole && roleRank(actorRole) < roleRank(o.requiredRole.role)) return `This needs a ${o.requiredRole.role} or higher (workflow: ${o.requiredRole.workflow}).`;
  return null;
}
