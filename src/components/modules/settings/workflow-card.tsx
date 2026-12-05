"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import type { WorkflowMeta, WorkflowRow } from "@/lib/api-client";
import { ROLES } from "@/lib/domain/permissions";
import { OPS, validateWorkflow, type Action, type Condition, type WorkflowEvent } from "@/lib/domain/workflow";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";

const OP_LABEL: Record<string, () => string> = { eq: () => t("is"), neq: () => t("is not"), gt: () => t("is more than"), gte: () => t("is at least"), lt: () => t("is less than"), lte: () => t("is at most"), contains: () => t("contains"), in: () => t("is one of") };
const FIELD_LABEL: Record<string, () => string> = { units: () => t("Units"), value: () => t("Value"), kind: () => t("Kind"), reason: () => t("Reason"), lines: () => t("Lines"), customer: () => t("Customer"), priority: () => t("Priority") };
const EMPTY: Omit<WorkflowRow, "id"> = { name: "", event: "adjustment.approve", active: true, conditions: [], action: { type: "require_role", role: "Admin" } };

const describeAction = (a: WorkflowRow["action"]) => (a.type === "require_role" ? t("needs a {role} or higher", { role: a.role }) : a.type === "block" ? t("is blocked: {message}", { message: a.message }) : t("is flagged: {label}", { label: a.label }));

/** Rules the server applies on stock adjustments and on releasing and shipping orders. Admin only. */
export function WorkflowCard() {
  const { can } = useAuth();
  const [rows, setRows] = React.useState<WorkflowRow[]>([]);
  const [meta, setMeta] = React.useState<WorkflowMeta>({});
  const [draft, setDraft] = React.useState<(Omit<WorkflowRow, "id"> & { id?: string }) | null>(null);
  const [tryOut, setTryOut] = React.useState<string | null>(null);
  const load = React.useCallback(() => { api.workflows().then((r) => { setRows(r.workflows); setMeta(r.events); }).catch(() => undefined); }, []);
  React.useEffect(() => { load(); }, [load]);
  if (!can("settings.edit")) return null;
  const fail = (e: unknown) => toast.error((e as Error).message);
  const fields = draft ? Object.keys(meta[draft.event]?.fields ?? {}) : [];
  const kindOf = (f: string) => meta[draft!.event]?.fields[f] ?? "text";
  const problems = draft ? validateWorkflow({ name: draft.name, event: draft.event as WorkflowEvent, conditions: draft.conditions as Condition[], action: draft.action as Action }) : [];
  const setCond = (i: number, patch: Partial<Condition>) => setDraft((d) => d && ({ ...d, conditions: d.conditions.map((c, j) => (j === i ? { ...c, ...patch } as Condition : c)) }));

  return (
    <Card>
      <CardHeader title={t("Workflows")} description={t("Rules the server applies to stock adjustments and to releasing and shipping orders: ask for a higher role, block the action, or flag it in the audit log.")}
        actions={<Button size="sm" onClick={() => setDraft({ ...EMPTY })}><Plus /> {t("Add workflow")}</Button>} />
      <CardContent className="space-y-2">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("No workflows yet.")}</p>}
        {rows.map((w) => (
          <div key={w.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm" data-testid="workflow-row">
            <span className="font-medium">{w.name}</span>
            {!w.active && <Badge tone="danger">{t("Switched off")}</Badge>}
            <span className="text-muted-foreground">{t(meta[w.event]?.label ?? w.event)}: {w.conditions.length ? w.conditions.map((c) => `${FIELD_LABEL[c.field]?.() ?? c.field} ${OP_LABEL[c.op]?.() ?? c.op} ${Array.isArray(c.value) ? c.value.join(", ") : c.value}`).join(" · ") : t("always")} → {describeAction(w.action)}</span>
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setDraft({ ...w })}>{t("Edit")}</Button>
              <Button size="sm" variant="ghost" onClick={() => api.saveWorkflow({ name: w.name, event: w.event, conditions: w.conditions, action: w.action, active: !w.active }, w.id).then(load).catch(fail)}>{w.active ? t("Switch off") : t("Switch on")}</Button>
              <Button size="sm" variant="ghost" aria-label={t("Remove {name}", { name: w.name })} onClick={() => api.deleteWorkflow(w.id).then(load).catch(fail)}><Trash2 /></Button>
            </span>
          </div>
        ))}
      </CardContent>
      <Dialog open={!!draft} onOpenChange={(o) => { if (!o) { setDraft(null); setTryOut(null); } }}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>{draft?.id ? t("Edit workflow") : t("Add workflow")}</DialogTitle>
            <DialogDescription>{t("When the action happens and every condition holds, the server applies the result.")}</DialogDescription>
          </DialogHeader>
          {draft && (
            <DialogBody className="space-y-3">
              <Field label={t("Name")} required><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={t("Large write-offs")} /></Field>
              <Field label={t("When")}>
                <Select value={draft.event} onValueChange={(v) => setDraft({ ...draft, event: v, conditions: [] })}>
                  <SelectTrigger aria-label={t("When")}><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.keys(meta).map((k) => <SelectItem key={k} value={k}>{t(meta[k].label)}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <fieldset className="space-y-2"><legend className="text-sm font-medium">{t("And every one of these holds")}</legend>
                {draft.conditions.map((c, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-2" data-testid="workflow-condition">
                    <Select value={c.field} onValueChange={(v) => setCond(i, { field: v, op: (meta[draft.event].fields[v] === "number" ? "gte" : "eq") as Condition["op"], value: meta[draft.event].fields[v] === "number" ? 0 : "" })}>
                      <SelectTrigger className="w-32" aria-label={t("Field")}><SelectValue /></SelectTrigger>
                      <SelectContent>{fields.map((f) => <SelectItem key={f} value={f}>{FIELD_LABEL[f]?.() ?? f}</SelectItem>)}</SelectContent>
                    </Select>
                    <Select value={c.op} onValueChange={(v) => setCond(i, { op: v as Condition["op"] })}>
                      <SelectTrigger className="w-36" aria-label={t("Comparison")}><SelectValue /></SelectTrigger>
                      <SelectContent>{OPS.filter((o) => (kindOf(c.field) === "number" ? ["eq", "neq", "gt", "gte", "lt", "lte"] : ["eq", "neq", "contains", "in"]).includes(o)).map((o) => <SelectItem key={o} value={o}>{OP_LABEL[o]()}</SelectItem>)}</SelectContent>
                    </Select>
                    <Input className="w-32" aria-label={t("Value")} type={kindOf(c.field) === "number" ? "number" : "text"} value={Array.isArray(c.value) ? c.value.join(", ") : String(c.value)}
                      onChange={(e) => setCond(i, { value: c.op === "in" ? e.target.value.split(",").map((x) => x.trim()).filter(Boolean) : kindOf(c.field) === "number" ? Number(e.target.value) : e.target.value })} />
                    <Button size="sm" variant="ghost" aria-label={t("Remove condition")} onClick={() => setDraft({ ...draft, conditions: draft.conditions.filter((_, j) => j !== i) })}><Trash2 /></Button>
                  </div>
                ))}
                <Button size="sm" variant="secondary" disabled={draft.conditions.length >= 10} onClick={() => setDraft({ ...draft, conditions: [...draft.conditions, { field: fields[0], op: "gte", value: 0 }] })}><Plus /> {t("Add condition")}</Button>
              </fieldset>
              <Field label={t("Then")}>
                <Select value={draft.action.type} onValueChange={(v) => setDraft({ ...draft, action: v === "require_role" ? { type: "require_role", role: "Admin" } : v === "block" ? { type: "block", message: "" } : { type: "flag", label: "" } })}>
                  <SelectTrigger aria-label={t("Then")}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="require_role">{t("Ask for a higher role")}</SelectItem>
                    <SelectItem value="block">{t("Block it")}</SelectItem>
                    <SelectItem value="flag">{t("Flag it in the audit log")}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              {draft.action.type === "require_role" && (
                <Field label={t("Lowest role allowed")}>
                  <Select value={draft.action.role} onValueChange={(v) => setDraft({ ...draft, action: { type: "require_role", role: v } })}>
                    <SelectTrigger aria-label={t("Lowest role allowed")}><SelectValue /></SelectTrigger>
                    <SelectContent>{ROLES.filter((r) => r !== "Viewer").map((r) => <SelectItem key={r} value={r}>{r}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              )}
              {draft.action.type === "block" && <Field label={t("Message shown to the person")} required><Input value={draft.action.message} onChange={(e) => setDraft({ ...draft, action: { type: "block", message: e.target.value } })} /></Field>}
              {draft.action.type === "flag" && <Field label={t("Label")} required><Input value={draft.action.label} onChange={(e) => setDraft({ ...draft, action: { type: "flag", label: e.target.value } })} /></Field>}
              {problems.length > 0 && <ul className="list-disc pl-5 text-xs text-danger">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
              {tryOut && <p className="rounded-md bg-subtle px-3 py-2 text-xs" role="status">{tryOut}</p>}
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => { setDraft(null); setTryOut(null); }}>{t("Cancel")}</Button>
            <Button variant="secondary" disabled={!draft?.id} title={t("Runs the saved workflows against typical numbers; nothing is changed")} onClick={() => draft && api.testWorkflow({ event: draft.event, facts: Object.fromEntries(Object.entries(meta[draft.event].fields).map(([f, k]) => [f, k === "number" ? 1000 : "sample"])), role: "Operator" }).then((r) => setTryOut(r.refused ?? (r.matched.length ? t("Would be allowed for an Operator; matched: {names}", { names: r.matched.join(", ") }) : t("No workflow applies to typical numbers")))).catch(fail)}>{t("Try it")}</Button>
            <Button disabled={!draft || problems.length > 0} onClick={() => draft && api.saveWorkflow({ name: draft.name.trim(), event: draft.event, active: draft.active, conditions: draft.conditions, action: draft.action }, draft.id).then(() => { setDraft(null); setTryOut(null); load(); }).catch(fail)}>{t("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
