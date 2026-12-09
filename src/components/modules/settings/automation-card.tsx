"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import type { AutomationDelivery, AutomationEndpoint } from "@/lib/api-client";
import { formatRelative } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useAuth } from "@/store/auth";

const KINDS: Record<AutomationEndpoint["kind"], () => string> = { conveyor: () => t("Conveyor or sorter"), robot: () => t("Robot"), pick_to_light: () => t("Pick-to-light"), generic: () => t("Other system") };
const EVENT_NAME: Record<string, () => string> = { "pick_task.created": () => t("A pick task is created"), "pick_line.confirmed": () => t("A pick line is confirmed"), "order.shipped": () => t("An order ships"), "order.created": () => t("An order is created"), "order.cancelled": () => t("An order is cancelled"), "inbound.created": () => t("An inbound delivery is announced"), "dock.booked": () => t("A dock appointment is booked"), "dock.no_show": () => t("A truck does not show up"), "dock.detention": () => t("A truck overstays its free time") };

/** Connect conveyors, sorters, robots and pick-to-light controllers: Stokka sends them signed events and accepts pick confirmations back. */
export function AutomationCard() {
  const { can } = useAuth();
  const [rows, setRows] = React.useState<AutomationEndpoint[]>([]);
  const [events, setEvents] = React.useState<string[]>([]);
  const [log, setLog] = React.useState<AutomationDelivery[]>([]);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ name: "", kind: "pick_to_light" as AutomationEndpoint["kind"], url: "", events: [] as string[] });
  const [secrets, setSecrets] = React.useState<{ secret: string; inboundKey: string } | null>(null);
  const load = React.useCallback(() => {
    api.automationEndpoints().then((r) => { setRows(r.endpoints); setEvents(r.events); }).catch(() => undefined);
    api.automationDeliveries().then((r) => setLog(r.deliveries)).catch(() => undefined);
  }, []);
  React.useEffect(() => { load(); }, [load]);
  const allowed = can("settings.edit");
  const fail = (e: unknown) => toast.error((e as Error).message);
  const toggle = (e: string) => setDraft((d) => ({ ...d, events: d.events.includes(e) ? d.events.filter((x) => x !== e) : [...d.events, e] }));

  if (!allowed) return null;
  return (
    <Card>
      <CardHeader title={t("Automation")} description={t("Send events to conveyors, robots and pick-to-light controllers, usually through their middleware. Each event is signed, retried when the receiver is down, and listed below.")}
        actions={<Button size="sm" onClick={() => { setDraft({ name: "", kind: "pick_to_light", url: "", events: ["pick_task.created"] }); setSecrets(null); setOpen(true); }}><Plus /> {t("Add endpoint")}</Button>} />
      <CardContent className="space-y-2">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("No automation endpoints yet.")}</p>}
        {rows.map((e) => (
          <div key={e.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm" data-testid="automation-endpoint">
            <span className="font-medium">{e.name}</span>
            <Badge tone="neutral">{KINDS[e.kind]()}</Badge>
            {!e.active && <Badge tone="danger">{t("Switched off")}</Badge>}
            {e.pending > 0 && <Badge tone="warning">{t("{n} waiting", { n: e.pending })}</Badge>}
            {e.failed > 0 && <Badge tone="danger">{t("{n} failed", { n: e.failed })}</Badge>}
            <span className="font-mono text-xs text-muted-foreground">{e.url}</span>
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => api.testAutomationEndpoint(e.id).then((r) => { (r.status === "delivered" ? toast.success : toast.error)(r.status === "delivered" ? t("Test event delivered") : (r.error ?? t("Test event not delivered"))); load(); }).catch(fail)}>{t("Send test")}</Button>
              <Button size="sm" variant="ghost" onClick={() => api.rotateEndpointSecret(e.id).then((r) => { setSecrets({ secret: r.secret, inboundKey: "" }); setOpen(true); }).catch(fail)}>{t("New secret")}</Button>
              <Button size="sm" variant="ghost" onClick={() => api.updateAutomationEndpoint(e.id, { active: !e.active }).then(load).catch(fail)}>{e.active ? t("Switch off") : t("Switch on")}</Button>
              <Button size="sm" variant="ghost" onClick={() => api.deleteAutomationEndpoint(e.id).then(load).catch(fail)}>{t("Remove")}</Button>
            </span>
          </div>
        ))}
        {log.length > 0 && (
          <div className="pt-2">
            <h3 className="mb-1 text-sm font-semibold">{t("Recent events")}</h3>
            <ul className="space-y-1 text-sm" data-testid="automation-log">
              {log.slice(0, 6).map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2"><span className="font-medium">{d.endpoint}</span><span className="font-mono text-xs">{d.event}</span><Badge tone={d.status === "delivered" ? "success" : d.status === "failed" ? "danger" : "warning"}>{d.status === "delivered" ? t("Delivered") : d.status === "failed" ? t("Failed") : t("Waiting")}</Badge><span className="text-xs text-muted-foreground">{formatRelative(d.createdAt)}{d.error ? ` · ${d.error}` : ""}</span>{d.status === "failed" && <Button size="sm" variant="ghost" onClick={() => api.replayDelivery(d.id).then(() => { toast.success(t("Queued again")); load(); }).catch(fail)}>{t("Send again")}</Button>}</li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{secrets ? t("Keep these safe") : t("Add endpoint")}</DialogTitle>
            <DialogDescription>{secrets ? t("They are shown only now. The signing secret lets the receiver check events really come from Stokka; the key lets the controller confirm picks.") : t("Where Stokka sends events. Use https, or http for an address on your own network.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {secrets ? (
              <>
                <Field label={t("Signing secret")}><Input readOnly value={secrets.secret} className="font-mono" data-testid="automation-secret" onFocus={(e) => e.currentTarget.select()} /></Field>
                {secrets.inboundKey && <Field label={t("Key for confirming picks")}><Input readOnly value={secrets.inboundKey} className="font-mono" onFocus={(e) => e.currentTarget.select()} /></Field>}
              </>
            ) : (
              <>
                <Field label={t("Name")} required><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="PTL-ZONE-A" /></Field>
                <Field label={t("Type")}>
                  <Select value={draft.kind} onValueChange={(v) => setDraft({ ...draft, kind: v as AutomationEndpoint["kind"] })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{(Object.keys(KINDS) as AutomationEndpoint["kind"][]).map((k) => <SelectItem key={k} value={k}>{KINDS[k]()}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label={t("Address")} required><Input value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://controller.example.com/stokka" className="font-mono" /></Field>
                <fieldset className="space-y-1"><legend className="text-sm font-medium">{t("Send me when")}</legend>
                  {events.map((e) => <label key={e} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.events.includes(e)} onChange={() => toggle(e)} />{(EVENT_NAME[e] ?? (() => e))()}</label>)}
                </fieldset>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{secrets ? t("Done") : t("Cancel")}</Button>
            {!secrets && <Button disabled={!draft.name.trim() || !draft.url.trim()} onClick={() => api.createAutomationEndpoint({ ...draft, name: draft.name.trim(), url: draft.url.trim() }).then((r) => { setSecrets({ secret: r.secret, inboundKey: r.inboundKey }); load(); }).catch(fail)}>{t("Add")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
