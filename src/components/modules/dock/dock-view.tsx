"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { PageHeader } from "@/components/shared/page-header";
import { Kpis, MiniTable } from "@/components/shared/mini-table";
import { EmptyState } from "@/components/shared/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { REFERENCE_NOW } from "@/lib/constants";
import { crossDockMatches, suggestDoor } from "@/lib/domain/dock";
import type { AppointmentStatus } from "@/types";
import { API_MODE } from "@/lib/api-session";
import { DockList, DockYard } from "./dock-yard";
import { t } from "@/lib/i18n";

const TONE: Record<AppointmentStatus, BadgeTone> = { scheduled: "primary", checked_in: "warning", completed: "success", cancelled: "neutral", no_show: "danger" };
const hhmm = (s: string) => s.slice(11, 16);
const local = (d: Date) => d.toISOString().slice(0, 16);

export function DockView() {
  const { warehouse, appointments, inbound, orders, locations, actions } = useWms();
  const { can } = useAuth();
  const allowed = can("dock.manage");
  const doors = React.useMemo(() => locations.filter((l) => l.type === "dock").map((l) => l.code), [locations]);
  const [carrier, setCarrier] = React.useState("");
  const [start, setStart] = React.useState(local(new Date(REFERENCE_NOW.getTime() + 3600000)));
  const [minutes, setMinutes] = React.useState("60");
  const [door, setDoor] = React.useState("");
  const [errors, setErrors] = React.useState<string[]>([]);

  const endIso = new Date(new Date(`${start}:00Z`).getTime() + (Number(minutes) || 0) * 60000).toISOString();
  const free = suggestDoor(appointments, doors, warehouse.id, `${start}:00.000Z`, endIso);
  const matches = React.useMemo(() => crossDockMatches(inbound, orders), [inbound, orders]);
  const sorted = [...appointments].sort((a, b) => a.start.localeCompare(b.start));
  const book = (e: React.FormEvent) => {
    e.preventDefault();
    const errs = actions.scheduleAppointment({ warehouseId: warehouse.id, door: door || free || "", direction: "inbound", carrier, start: `${start}:00.000Z`, end: endIso }) as string[] | undefined;
    setErrors(errs ?? []);
    if (errs && errs.length === 0) { toast.success(t("Appointment booked")); setCarrier(""); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title={t("Dock & Cross-dock")} description={t("Door appointments and direct-to-order opportunities · {name}", { name: warehouse.name })} />
      <Kpis items={[["Open appointments", appointments.filter((a) => a.status === "scheduled" || a.status === "checked_in").length], ["Checked in", appointments.filter((a) => a.status === "checked_in").length], ["Dock doors", doors.length], ["Cross-dock matches", matches.length]]} />
      <Tabs defaultValue={API_MODE ? "yard" : "appointments"}>
        <TabsList>
          {API_MODE && <TabsTrigger value="yard">{t("Yard & booking")}</TabsTrigger>}
          <TabsTrigger value="appointments">{t("Appointments")}</TabsTrigger>
          <TabsTrigger value="crossdock">{t("Cross-dock")}</TabsTrigger>
        </TabsList>
        <TabsContent value="appointments" className="space-y-3">
          {API_MODE ? <DockList /> : <>
          <form onSubmit={book} aria-label={t("Book appointment")} className="flex flex-wrap items-end gap-3 rounded-lg border bg-surface p-4 shadow-card">
            <label className="text-xs">{t("Carrier")}<Input value={carrier} onChange={(e) => setCarrier(e.target.value)} required className="mt-1 w-40" /></label>
            <label className="text-xs">{t("Start (UTC)")}<Input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} required className="mt-1" /></label>
            <label className="text-xs">{t("Minutes")}<Input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className="mt-1 w-20" /></label>
            <label className="text-xs">{t("Door")}
              <select value={door} onChange={(e) => setDoor(e.target.value)} className="mt-1 block h-9 rounded-md border bg-surface px-2 text-sm">
                <option value="">{t("Auto (")}{free ?? t("none free")})</option>
                {doors.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </label>
            <Button type="submit" disabled={!allowed} title={allowed ? undefined : t("Needs the Supervisor role")}>{t("Book appointment")}</Button>
            {errors.length > 0 && <ul role="alert" className="w-full text-sm text-danger-text">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
          </form>
          {sorted.length === 0 ? <EmptyState title={t("No appointments")} /> : (
            <MiniTable caption={t("Dock appointments")} head={["ID", "Door", "Carrier", "Reference", "Window (UTC)", "Status", { label: "Actions", right: true }]}>
              {sorted.map((a) => (
                <tr key={a.id}>
                  <td className="px-3 py-2 font-mono">{a.id}</td>
                  <td className="px-3 py-2">{a.door}</td>
                  <td className="px-3 py-2">{a.carrier}</td>
                  <td className="px-3 py-2">{a.ref ?? "—"}</td>
                  <td className="px-3 py-2 tabular">{a.start.slice(5, 10)} {hhmm(a.start)}–{hhmm(a.end)}</td>
                  <td className="px-3 py-2"><Badge tone={TONE[a.status]}>{a.status.replace("_", " ")}</Badge></td>
                  <td className="px-3 py-2 text-right">
                    <span className="inline-flex gap-1">
                      {a.status === "scheduled" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => actions.setAppointmentStatus(a.id, "checked_in")} aria-label={t("Check in {id}", { id: a.id })}>{t("Check in")}</Button>}
                      {a.status === "checked_in" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => actions.setAppointmentStatus(a.id, "completed")} aria-label={t("Complete {id}", { id: a.id })}>{t("Complete")}</Button>}
                      {a.status === "scheduled" && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => actions.setAppointmentStatus(a.id, "no_show")} aria-label={t("No-show {id}", { id: a.id })}>{t("No-show")}</Button>}
                      {(a.status === "scheduled" || a.status === "checked_in") && <Button size="sm" variant="outline" disabled={!allowed} onClick={() => actions.setAppointmentStatus(a.id, "cancelled")} aria-label={t("Cancel {id}", { id: a.id })}>{t("Cancel")}</Button>}
                    </span>
                  </td>
                </tr>
              ))}
            </MiniTable>
          )}
          </>}
        </TabsContent>
        {API_MODE && <TabsContent value="yard"><DockYard /></TabsContent>}
        <TabsContent value="crossdock">
          {matches.length === 0 ? <EmptyState title={t("No cross-dock opportunities")} description={t("Backordered orders matching incoming ASN quantity appear here.")} /> : (
            <MiniTable caption={t("Cross-dock matches")} head={["ASN", "Order", "SKU", { label: "Qty", right: true }, "Priority", { label: "", right: true }]}>
              {matches.map((m) => (
                <tr key={`${m.asnId}${m.orderId}${m.sku}`}>
                  <td className="px-3 py-2 font-mono">{m.asnId}</td>
                  <td className="px-3 py-2 font-mono">{m.orderId}</td>
                  <td className="px-3 py-2">{m.sku}</td>
                  <td className="px-3 py-2 text-right tabular">{m.quantity}</td>
                  <td className="px-3 py-2">{m.priority}</td>
                  <td className="px-3 py-2 text-right"><Button size="sm" variant="outline" disabled={!allowed} onClick={() => { actions.assignCrossDock(m); toast.success(t("Cross-dock noted on {asnId} and {orderId}", { asnId: m.asnId, orderId: m.orderId })); }} aria-label={t("Assign cross-dock {asnId} to {orderId}", { asnId: m.asnId, orderId: m.orderId })}>{t("Assign")}</Button></td>
                </tr>
              ))}
            </MiniTable>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
