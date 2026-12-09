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
import type { EdiMessageRow, EdiPartner } from "@/lib/api-client";
import { formatRelative } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useAuth } from "@/store/auth";

const EMPTY = (siteId: string): Omit<EdiPartner, "id"> => ({ name: "", partnerId: "", partnerQualifier: "14", ourId: "", ourQualifier: "14", siteId, customer: "", sendDesadv: true, active: true });
const TONE = { processed: "success", sent: "success", pending: "warning", error: "danger" } as const;

/** EDIFACT with retailers: who we exchange with, what arrived and what is waiting to be collected. */
export function EdiCard() {
  const { can } = useAuth();
  const [partners, setPartners] = React.useState<EdiPartner[]>([]);
  const [messages, setMessages] = React.useState<EdiMessageRow[]>([]);
  const [sites, setSites] = React.useState<{ id: string; code: string; name: string }[]>([]);
  const [edit, setEdit] = React.useState<{ id?: string; v: Omit<EdiPartner, "id"> } | null>(null);
  const [upload, setUpload] = React.useState<string | null>(null);
  const [view, setView] = React.useState<{ title: string; text: string } | null>(null);
  const load = React.useCallback(() => {
    api.ediPartners().then((r) => setPartners(r.partners)).catch(() => undefined);
    api.ediMessages().then((r) => setMessages(r.messages)).catch(() => undefined);
    api.sites().then((r) => setSites(r.sites)).catch(() => undefined);
  }, []);
  React.useEffect(() => { load(); }, [load]);
  if (!can("settings.edit")) return null;
  const fail = (e: unknown) => toast.error((e as Error).message);
  const set = (patch: Partial<Omit<EdiPartner, "id">>) => setEdit((e) => (e ? { ...e, v: { ...e.v, ...patch } } : e));
  const statusLabel = (s: EdiMessageRow["status"]) => ({ processed: t("Processed"), sent: t("Collected"), pending: t("Waiting"), error: t("Rejected") })[s];
  return (
    <Card>
      <CardHeader title={t("EDI (EDIFACT)")} description={t("Receive orders from large retailers (ORDERS) and answer shipments with despatch advices (DESADV). Messages travel over the API with an EDI key, or you can upload one here.")}
        actions={<><Button size="sm" variant="outline" onClick={() => setUpload("")}>{t("Upload message")}</Button><Button size="sm" onClick={() => setEdit({ v: EMPTY(sites[0]?.id ?? "") })}><Plus /> {t("Add partner")}</Button></>} />
      <CardContent className="space-y-2">
        {partners.length === 0 && <p className="text-sm text-muted-foreground">{t("No trading partners yet.")}</p>}
        {partners.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm" data-testid="edi-partner">
            <span className="font-medium">{p.name}</span>
            <span className="font-mono text-xs">{p.partnerId} → {p.ourId}</span>
            {!p.active && <Badge tone="danger">{t("Switched off")}</Badge>}
            {p.sendDesadv && <Badge tone="neutral">DESADV</Badge>}
            <span className="ml-auto flex gap-1">
              <Button size="sm" variant="ghost" onClick={() => setEdit({ id: p.id, v: { ...p } })}>{t("Edit")}</Button>
              <Button size="sm" variant="ghost" onClick={() => api.deleteEdiPartner(p.id).then(load).catch(fail)}>{t("Remove")}</Button>
            </span>
          </div>
        ))}
        {messages.length > 0 && (
          <div className="pt-2">
            <h3 className="mb-1 text-sm font-semibold">{t("Recent messages")}</h3>
            <ul className="space-y-1 text-sm" data-testid="edi-log">
              {messages.slice(0, 10).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{m.partner}</span><span className="font-mono text-xs">{m.direction === "in" ? "←" : "→"} {m.type} {m.orderNumber ?? ""}</span>
                  <Badge tone={TONE[m.status]}>{statusLabel(m.status)}</Badge>
                  <span className="text-xs text-muted-foreground">{formatRelative(m.createdAt)}{m.error ? ` · ${m.error}` : ""}</span>
                  <Button size="sm" variant="ghost" onClick={() => api.ediMessage(m.id).then((r) => setView({ title: `${m.type} ${m.reference}`, text: r.raw })).catch(fail)}>{t("View")}</Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>{edit?.id ? t("Edit partner") : t("Add partner")}</DialogTitle><DialogDescription>{t("Orders are matched to this partner by the sender id in the message (usually a GLN).")}</DialogDescription></DialogHeader>
          {edit && (
            <DialogBody className="space-y-3">
              <Field label={t("Name")} required><Input value={edit.v.name} onChange={(e) => set({ name: e.target.value })} placeholder="BigRetail" /></Field>
              <Field label={t("Their id (sender)")} required><Input value={edit.v.partnerId} onChange={(e) => set({ partnerId: e.target.value })} className="font-mono" placeholder="5412345000013" /></Field>
              <Field label={t("Our id (recipient)")} required><Input value={edit.v.ourId} onChange={(e) => set({ ourId: e.target.value })} className="font-mono" placeholder="4056789000019" /></Field>
              <Field label={t("Receive orders at")}>
                <Select value={edit.v.siteId} onValueChange={(v) => set({ siteId: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t("Customer name on orders")}><Input value={edit.v.customer} onChange={(e) => set({ customer: e.target.value })} placeholder={edit.v.name} /></Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.v.sendDesadv} onChange={(e) => set({ sendDesadv: e.target.checked })} />{t("Send a despatch advice (DESADV) when an order ships")}</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.v.active} onChange={(e) => set({ active: e.target.checked })} />{t("Active")}</label>
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEdit(null)}>{t("Cancel")}</Button>
            <Button disabled={!edit || !edit.v.name.trim() || !edit.v.partnerId.trim() || !edit.v.ourId.trim() || !edit.v.siteId} onClick={() => edit && api.saveEdiPartner({ ...edit.v, name: edit.v.name.trim() }, edit.id).then(() => { setEdit(null); load(); }).catch(fail)}>{t("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={upload !== null} onOpenChange={(o) => !o && setUpload(null)}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>{t("Upload an EDIFACT message")}</DialogTitle><DialogDescription>{t("Paste an ORDERS interchange (UNB … UNZ). It is processed exactly like one sent over the API.")}</DialogDescription></DialogHeader>
          <DialogBody><textarea aria-label={t("EDIFACT message")} className="h-56 w-full rounded-md border bg-background p-2 font-mono text-xs" value={upload ?? ""} onChange={(e) => setUpload(e.target.value)} /></DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setUpload(null)}>{t("Cancel")}</Button>
            <Button disabled={(upload ?? "").trim().length < 10} onClick={() => api.uploadEdi(upload ?? "").then((r) => { toast.success(r.duplicate ? t("Already received") : t("Created orders: {orders}", { orders: r.orders.join(", ") })); setUpload(null); load(); }).catch((e) => { fail(e); load(); })}>{t("Process")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>{view?.title}</DialogTitle><DialogDescription>{t("The message exactly as exchanged.")}</DialogDescription></DialogHeader>
          <DialogBody><pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-md border bg-muted p-2 font-mono text-xs">{view?.text}</pre></DialogBody>
          <DialogFooter><Button variant="ghost" onClick={() => setView(null)}>{t("Close")}</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
