"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { Avatar } from "@/components/ui/avatar";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { LABOR_STANDARD, performance, suggestAssignments } from "@/lib/domain/planning";
import { t, t as tr, tx } from "@/lib/i18n";

export function LaborView() {
  const { warehouse, employees, pickTasks, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const staff = employees.filter((e) => e.status === "on_shift" || e.status === "on_break");
  const rows = staff.map((e) => ({ e, perf: performance(e), load: pickTasks.filter((t) => t.assigneeId === e.id && t.status !== "completed").length })).sort((a, b) => (b.perf ?? -1) - (a.perf ?? -1));
  const plan = React.useMemo(() => suggestAssignments(pickTasks, employees), [pickTasks, employees]);
  const rated = rows.filter((r) => r.perf !== null);
  const avg = rated.length ? Math.round(rated.reduce((s, r) => s + r.perf!, 0) / rated.length) : 0;
  const below = rated.filter((r) => r.perf! < 80).length;

  const assign = () =>
    confirm({
      title: t("Assign {length} open task{v1}?", { length: plan.length, v1: plan.length === 1 ? "" : "s" }),
      description: t("Tasks go to on-shift pickers: same zone first, then the lightest load."),
      items: plan.map((p) => `${p.taskId} → ${employees.find((e) => e.id === p.employeeId)?.name} (${p.reason})`),
      confirmLabel: t("Assign {length}", { length: plan.length }),
      onConfirm: () => { plan.forEach((p) => { const e = employees.find((x) => x.id === p.employeeId); if (e) actions.assignTask(p.taskId, e); }); toast.success(tr("{length} tasks assigned", { length: plan.length })); },
    });

  return (
    <div className="space-y-4">
      <PageHeader
        title={tr("Labor Management")}
        description={tr("Productivity against standards and task assignment · {name}", { name: warehouse.name })}
        actions={<Button onClick={assign} disabled={!can("plan.release") || plan.length === 0}>{tr("Auto-assign open tasks (")}{plan.length})</Button>}
      />
      <Kpis items={[["On shift", staff.length], ["Avg. vs standard", `${avg}%`], ["Below 80% of standard", below], ["Unassigned tasks", pickTasks.filter((t) => !t.assigneeId && t.status !== "completed").length]]} />
      <MiniTable caption={tr("Operator productivity")} head={["Operator", "Role", "Zone", { label: "Units/hr", right: true }, "Standard", { label: "Accuracy", right: true }, { label: "Open tasks", right: true }]}>
        {rows.map(({ e, perf, load }) => (
          <tr key={e.id}>
            <td className="px-3 py-2"><span className="flex items-center gap-2"><Avatar name={e.name} size="xs" />{e.name}</span></td>
            <td className="px-3 py-2 text-muted-foreground">{tx(e.role)}</td>
            <td className="px-3 py-2">{e.zone}</td>
            <td className="px-3 py-2 text-right tabular">{e.unitsPerHour}</td>
            <td className="px-3 py-2">
              {perf === null ? <span className="text-muted-foreground">{tr("No standard")}</span> : (
                <span className="flex w-40 items-center gap-2"><Progress value={Math.min(100, perf)} tone={perf >= 100 ? "success" : perf >= 80 ? "primary" : "warning"} label={tr("{name} at {perf}% of {v2} units per hour", { name: e.name, perf: perf, v2: LABOR_STANDARD[e.role] })} /><span className="text-2xs tabular text-muted-foreground">{perf}%</span></span>
              )}
            </td>
            <td className="px-3 py-2 text-right tabular">{e.accuracy}%</td>
            <td className="px-3 py-2 text-right tabular">{load}</td>
          </tr>
        ))}
      </MiniTable>
      {dialog}
    </div>
  );
}
