import { describe, expect, it } from "vitest";
import { evaluate, matches, refusal, validateWorkflow, type WorkflowDef } from "@/lib/domain/workflow";

const wf = (over: Partial<WorkflowDef>): WorkflowDef => ({ id: "1", name: "w", event: "adjustment.approve", active: true, conditions: [], action: { type: "flag", label: "x" }, ...over });

describe("workflow conditions", () => {
  it("compares numbers and text, ignoring case in text", () => {
    expect(matches({ field: "value", op: "gt", value: 100 }, { value: 101 })).toBe(true);
    expect(matches({ field: "value", op: "gte", value: 100 }, { value: 100 })).toBe(true);
    expect(matches({ field: "value", op: "lt", value: 100 }, { value: 100 })).toBe(false);
    expect(matches({ field: "customer", op: "eq", value: "acme" }, { customer: "ACME" })).toBe(true);
    expect(matches({ field: "customer", op: "contains", value: "cm" }, { customer: "Acme Ltd" })).toBe(true);
    expect(matches({ field: "priority", op: "in", value: ["high", "urgent"] }, { priority: "Urgent" })).toBe(true);
    expect(matches({ field: "priority", op: "neq", value: "low" }, { priority: "high" })).toBe(true);
  });
  it("never matches a fact that is missing", () => {
    expect(matches({ field: "value", op: "lt", value: 5 }, {})).toBe(false);
  });
});

describe("workflow validation", () => {
  it("lists every problem", () => {
    const p = validateWorkflow({ name: " ", event: "order.ship", conditions: [{ field: "nope", op: "eq", value: 1 }, { field: "customer", op: "gt", value: "x" }, { field: "value", op: "gt", value: "ten" as unknown as number }], action: { type: "block", message: "" } });
    expect(p).toHaveLength(5);
  });
  it("accepts a sound workflow", () => {
    expect(validateWorkflow({ name: "Big writes", event: "adjustment.approve", conditions: [{ field: "value", op: "gte", value: 500 }], action: { type: "require_role", role: "Admin" } })).toEqual([]);
  });
});

describe("evaluation", () => {
  const big = wf({ name: "Big", conditions: [{ field: "value", op: "gte", value: 500 }], action: { type: "require_role", role: "Admin" } });
  const huge = wf({ name: "Huge", conditions: [{ field: "value", op: "gte", value: 5000 }], action: { type: "block", message: "Needs the finance director" } });
  it("takes the highest role asked for and refuses lower roles", () => {
    const mid = wf({ name: "Mid", conditions: [{ field: "value", op: "gte", value: 100 }], action: { type: "require_role", role: "Manager" } });
    const o = evaluate([mid, big], "adjustment.approve", { value: 600 });
    expect(o.requiredRole).toEqual({ role: "Admin", workflow: "Big" });
    expect(refusal(o, "Manager")).toMatch(/Admin or higher/);
    expect(refusal(o, "Admin")).toBeNull();
  });
  it("a block refuses everyone, even an Admin", () => {
    const o = evaluate([big, huge], "adjustment.approve", { value: 6000 });
    expect(refusal(o, "Admin")).toMatch(/finance director/);
  });
  it("ignores other events, switched-off workflows and non-matching conditions", () => {
    expect(evaluate([wf({ ...big, event: "order.ship" })], "adjustment.approve", { value: 9999 }).matched).toEqual([]);
    expect(evaluate([wf({ ...big, active: false })], "adjustment.approve", { value: 9999 }).matched).toEqual([]);
    expect(evaluate([big], "adjustment.approve", { value: 10 }).matched).toEqual([]);
  });
  it("collects flags and treats no conditions as always", () => {
    const o = evaluate([wf({ name: "Watch" })], "adjustment.approve", { value: 1 });
    expect(o.flags).toEqual([{ workflow: "Watch", label: "x" }]);
    expect(refusal(o, "Operator")).toBeNull();
  });
});
