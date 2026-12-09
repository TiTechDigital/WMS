"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import type { EdiMessageRow, EdiPartner, EdiPartnerInput, EdiXref } from "@/lib/api-client";
import { formatRelative } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useAuth } from "@/store/auth";

type Draft = EdiPartnerInput & { password: string; privateKey: string; ourKey: string };
const EMPTY = (siteId: string): Draft => ({
  name: "", partnerId: "", partnerQualifier: "14", ourId: "", ourQualifier: "14", siteId, customer: "", sendDesadv: true, sendOrdrsp: false, sendInvoic: false, sendContrl: false, active: true,
  transport: "api", config: {}, profile: {}, partnerCert: null, ourCert: null, password: "", privateKey: "", ourKey: "",
});
const TONE = { processed: "success", sent: "success", acked: "success", pending: "warning", error: "danger", nacked: "danger" } as const;
const TRANSPORT = { api: () => t("API (the partner or its middleware calls us)"), sftp: () => t("SFTP (we collect and drop files)"), as2: () => t("AS2 (signed and encrypted over HTTPS)") };

/** EDIFACT with retailers: who we exchange with, over which channel, what arrived and what is waiting. */
export function EdiCard() {
  const { can } = useAuth();
  const [partners, setPartners] = React.useState<EdiPartner[]>([]);
  const [messages, setMessages] = React.useState<EdiMessageRow[]>([]);
  const [xrefs, setXrefs] = React.useState<EdiXref[]>([]);
  const [sites, setSites] = React.useState<{ id: string; code: string; name: string }[]>([]);
  const [edit, setEdit] = React.useState<{ id?: string; v: Draft; hasSecrets?: boolean } | null>(null);
  const [checks, setChecks] = React.useState<{ name: string; ok: boolean; detail: string }[] | null>(null);
  const [upload, setUpload] = React.useState<string | null>(null);
  const [view, setView] = React.useState<{ title: string; text: string } | null>(null);
  const [codes, setCodes] = React.useState<{ partnerId: string; kind: "gtin" | "buyer_sku"; code: string; sku: string; unitsPer: string } | null>(null);
  const load = React.useCallback(() => {
    api.ediPartners().then((r) => setPartners(r.partners)).catch(() => undefined);
    api.ediMessages().then((r) => setMessages(r.messages)).catch(() => undefined);
    api.ediXrefs().then((r) => setXrefs(r.xrefs)).catch(() => undefined);
    api.sites().then((r) => setSites(r.sites)).catch(() => undefined);
  }, []);
  React.useEffect(() => { load(); }, [load]);
  if (!can("settings.edit")) return null;
  const fail = (e: unknown) => toast.error((e as Error).message);
  const set = (patch: Partial<Draft>) => setEdit((e) => (e ? { ...e, v: { ...e.v, ...patch } } : e));
  const setCfg = (patch: Partial<Draft["config"]>) => setEdit((e) => (e ? { ...e, v: { ...e.v, config: { ...e.v.config, ...patch } } } : e));
  const setProfile = (patch: Partial<Draft["profile"]>) => setEdit((e) => (e ? { ...e, v: { ...e.v, profile: { ...e.v.profile, ...patch } } } : e));
  const statusLabel = (s: EdiMessageRow["status"]) => ({ processed: t("Processed"), sent: t("Sent"), acked: t("Confirmed"), pending: t("Waiting"), error: t("Rejected"), nacked: t("Failed") })[s];
  const openEdit = (p?: EdiPartner) => { setChecks(null); setEdit(p ? { id: p.id, hasSecrets: p.hasSecrets, v: { ...p, password: "", privateKey: "", ourKey: "" } } : { v: EMPTY(sites[0]?.id ?? "") }); };
  const save = () => {
    if (!edit) return;
    const { password, privateKey, ourKey, ...rest } = edit.v;
    const body: EdiPartnerInput = { ...rest, name: rest.name.trim() };
    if (password) body.password = password;
    if (privateKey) body.privateKey = privateKey;
    if (ourKey) body.ourKey = ourKey;
    api.saveEdiPartner(body, edit.id).then((r) => {
      toast.success(t("Saved"));
      if (!edit.id) setEdit({ id: (r as { id: string }).id, hasSecrets: !!(password || privateKey || ourKey), v: { ...edit.v, password: "", privateKey: "", ourKey: "" } });
      load();
    }).catch(fail);
  };
  const v = edit?.v;
  return (
    <Card>
      <CardHeader title={t("EDI (EDIFACT)")} description={t("Exchange orders, order responses, despatch advices, invoices, receiving advices and acknowledgements with large retailers, over the API, SFTP or AS2.")}
        actions={<><Button size="sm" variant="outline" onClick={() => setCodes({ partnerId: "all", kind: "gtin", code: "", sku: "", unitsPer: "1" })}>{t("Product codes")}</Button><Button size="sm" variant="outline" onClick={() => setUpload("")}>{t("Upload message")}</Button><Button size="sm" onClick={() => openEdit()}><Plus /> {t("Add partner")}</Button></>} />
      <CardContent className="space-y-2">
        {partners.length === 0 && <p className="text-sm text-muted-foreground">{t("No trading partners yet.")}</p>}
        {partners.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm" data-testid="edi-partner">
            <span className="font-medium">{p.name}</span>
            <span className="font-mono text-xs">{p.partnerId} → {p.ourId}</span>
            <Badge tone="neutral">{p.transport.toUpperCase()}</Badge>
            {!p.active && <Badge tone="danger">{t("Switched off")}</Badge>}
            {[p.sendOrdrsp && "ORDRSP", p.sendDesadv && "DESADV", p.sendInvoic && "INVOIC", p.sendContrl && "CONTRL"].filter(Boolean).map((m) => <Badge key={String(m)} tone="neutral">{m}</Badge>)}
            <span className="ml-auto flex gap-1">
              {p.transport !== "api" && <Button size="sm" variant="ghost" onClick={() => api.syncEdiPartner(p.id).then((r) => { toast.success(t("Received {a}, refused {b}, sent {c}", { a: r.received, b: r.rejected, c: r.sent })); load(); }).catch(fail)}>{t("Sync now")}</Button>}
              <Button size="sm" variant="ghost" onClick={() => openEdit(p)}>{t("Edit")}</Button>
              <Button size="sm" variant="ghost" onClick={() => api.deleteEdiPartner(p.id).then(load).catch(fail)}>{t("Remove")}</Button>
            </span>
          </div>
        ))}
        {messages.length > 0 && (
          <div className="pt-2">
            <h3 className="mb-1 text-sm font-semibold">{t("Recent messages")}</h3>
            <ul className="space-y-1 text-sm" data-testid="edi-log">
              {messages.slice(0, 12).map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{m.partner}</span><span className="font-mono text-xs">{m.direction === "in" ? "←" : "→"} {m.type} {m.orderNumber ?? ""}</span>
                  <Badge tone={TONE[m.status]}>{statusLabel(m.status)}</Badge>
                  <span className="text-xs text-muted-foreground">{formatRelative(m.createdAt)}{m.error ? ` · ${m.error}` : ""}</span>
                  <Button size="sm" variant="ghost" onClick={() => api.ediMessage(m.id).then((r) => setView({ title: `${m.type} ${m.reference}`, text: r.raw })).catch(fail)}>{t("View")}</Button>
                  {m.direction === "out" && (m.status === "nacked" || m.status === "sent") && <Button size="sm" variant="ghost" onClick={() => api.retryEdiMessage(m.id).then(() => { toast.success(t("Queued again")); load(); }).catch(fail)}>{t("Send again")}</Button>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>

      <Dialog open={!!edit} onOpenChange={(o) => !o && setEdit(null)}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>{edit?.id ? t("Edit partner") : t("Add partner")}</DialogTitle><DialogDescription>{t("Orders are matched to this partner by the sender id in the message (usually a GLN).")}</DialogDescription></DialogHeader>
          {v && (
            <DialogBody className="max-h-[70vh] space-y-3 overflow-y-auto">
              <Field label={t("Name")} required><Input value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="BigRetail" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("Their id (sender)")} required><Input value={v.partnerId} onChange={(e) => set({ partnerId: e.target.value })} className="font-mono" placeholder="5412345000013" /></Field>
                <Field label={t("Our id (recipient)")} required><Input value={v.ourId} onChange={(e) => set({ ourId: e.target.value })} className="font-mono" placeholder="4056789000019" /></Field>
              </div>
              <Field label={t("Receive orders at")}>
                <Select value={v.siteId} onValueChange={(x) => set({ siteId: x })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t("Customer name on orders and invoices")}><Input value={v.customer} onChange={(e) => set({ customer: e.target.value })} placeholder={v.name} /></Field>

              <fieldset className="space-y-1"><legend className="text-sm font-medium">{t("We send")}</legend>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.sendOrdrsp} onChange={(e) => set({ sendOrdrsp: e.target.checked })} />{t("Order response (ORDRSP) when an order is accepted or refused")}</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.sendDesadv} onChange={(e) => set({ sendDesadv: e.target.checked })} />{t("Despatch advice (DESADV) when an order ships")}</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.sendInvoic} onChange={(e) => set({ sendInvoic: e.target.checked })} />{t("Invoice (INVOIC) when an invoice is issued")}</label>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.sendContrl} onChange={(e) => set({ sendContrl: e.target.checked })} />{t("Acknowledgement (CONTRL) for every message we receive")}</label>
              </fieldset>

              <Field label={t("Channel")}>
                <Select value={v.transport} onValueChange={(x) => set({ transport: x as Draft["transport"] })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{(Object.keys(TRANSPORT) as (keyof typeof TRANSPORT)[]).map((k) => <SelectItem key={k} value={k}>{TRANSPORT[k]()}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {v.transport === "sftp" && (
                <div className="space-y-3 rounded-md border p-3">
                  <div className="grid grid-cols-3 gap-3">
                    <Field label={t("Server")} required><Input className="col-span-2 font-mono" value={v.config.host ?? ""} onChange={(e) => setCfg({ host: e.target.value })} placeholder="sftp.retailer.com" /></Field>
                    <Field label={t("Port")}><Input type="number" value={v.config.port ?? 22} onChange={(e) => setCfg({ port: Number(e.target.value) })} /></Field>
                  </div>
                  <Field label={t("User")} required><Input value={v.config.username ?? ""} onChange={(e) => setCfg({ username: e.target.value })} /></Field>
                  <Field label={t("Host key fingerprint")} required hint={t("The server's SHA-256 fingerprint, e.g. SHA256:abc… Stokka only talks to a server that shows exactly this key.")}><Input className="font-mono" value={v.config.hostFingerprint ?? ""} onChange={(e) => setCfg({ hostFingerprint: e.target.value })} /></Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={t("Folder we collect from")}><Input className="font-mono" value={v.config.inboundDir ?? "/in"} onChange={(e) => setCfg({ inboundDir: e.target.value })} /></Field>
                    <Field label={t("Folder we drop files in")}><Input className="font-mono" value={v.config.outboundDir ?? "/out"} onChange={(e) => setCfg({ outboundDir: e.target.value })} /></Field>
                  </div>
                  <Field label={t("Password")} hint={edit?.hasSecrets ? t("Stored encrypted. Leave empty to keep it.") : undefined}><Input type="password" autoComplete="new-password" value={v.password} onChange={(e) => set({ password: e.target.value })} /></Field>
                  <Field label={t("Private key (instead of a password)")}><Textarea className="h-20 font-mono text-xs" value={v.privateKey} onChange={(e) => set({ privateKey: e.target.value })} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" /></Field>
                </div>
              )}
              {v.transport === "as2" && (
                <div className="space-y-3 rounded-md border p-3">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={t("Their AS2 id")} required><Input className="font-mono" value={v.config.as2From ?? ""} onChange={(e) => setCfg({ as2From: e.target.value })} /></Field>
                    <Field label={t("Our AS2 id")} required><Input className="font-mono" value={v.config.as2To ?? ""} onChange={(e) => setCfg({ as2To: e.target.value })} /></Field>
                  </div>
                  <Field label={t("Their AS2 address (to send to)")} hint={t("Messages they send to us arrive at /edi/as2 on this server.")}><Input className="font-mono" value={v.config.url ?? ""} onChange={(e) => setCfg({ url: e.target.value })} placeholder="https://as2.retailer.com/receive" /></Field>
                  <Field label={t("Their certificate (PEM)")}><Textarea className="h-20 font-mono text-xs" value={v.partnerCert ?? ""} onChange={(e) => set({ partnerCert: e.target.value || null })} placeholder="-----BEGIN CERTIFICATE-----" /></Field>
                  <Field label={t("Our certificate (give this to the partner)")}>
                    <Textarea readOnly className="h-20 font-mono text-xs" value={v.ourCert ?? ""} placeholder={t("None yet")} />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={!edit?.id} onClick={() => edit?.id && api.generateEdiCertificate(edit.id).then((r) => { set({ ourCert: r.certificate }); toast.success(t("Certificate made, valid until {d}", { d: r.notAfter })); load(); }).catch(fail)}>{t("Make our certificate")}</Button>
                    {!edit?.id && <span className="text-xs text-muted-foreground">{t("Save the partner first.")}</span>}
                  </div>
                  <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.config.encrypt !== false} onChange={(e) => setCfg({ encrypt: e.target.checked })} />{t("Encrypt what we send")}</label>
                </div>
              )}
              {edit?.id && v.transport !== "api" && (
                <div className="space-y-1">
                  <Button size="sm" variant="outline" onClick={() => api.testEdiPartner(edit.id!).then((r) => setChecks(r.checks)).catch(fail)}>{t("Test the channel")}</Button>
                  {checks?.map((c) => <p key={c.name} className={`text-xs ${c.ok ? "text-success" : "text-danger"}`}>{c.ok ? "✓" : "✗"} {c.name}: {c.detail}</p>)}
                </div>
              )}

              <fieldset className="space-y-2 rounded-md border p-3"><legend className="px-1 text-sm font-medium">{t("Message format (from the partner's guide)")}</legend>
                <div className="grid grid-cols-3 gap-3">
                  <Field label={t("Directory")}>
                    <Select value={v.profile.version ?? "D96A"} onValueChange={(x) => setProfile({ version: x as "D96A" | "D01B" })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="D96A">D.96A</SelectItem><SelectItem value="D01B">D.01B</SelectItem></SelectContent>
                    </Select>
                  </Field>
                  <Field label={t("Unit code")}><Input className="font-mono" value={v.profile.unit ?? "PCE"} onChange={(e) => setProfile({ unit: e.target.value.toUpperCase().slice(0, 3) })} /></Field>
                  <Field label={t("Product code type")}><Input className="font-mono" value={v.profile.gtinQualifier ?? "EN"} onChange={(e) => setProfile({ gtinQualifier: e.target.value.toUpperCase().slice(0, 2) })} /></Field>
                </div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.profile.echoBuyerSku === true} onChange={(e) => setProfile({ echoBuyerSku: e.target.checked })} />{t("Repeat their article number on despatch advices")}</label>
              </fieldset>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => set({ active: e.target.checked })} />{t("Active")}</label>
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEdit(null)}>{t("Close")}</Button>
            <Button disabled={!v || !v.name.trim() || !v.partnerId.trim() || !v.ourId.trim() || !v.siteId} onClick={save}>{t("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!codes} onOpenChange={(o) => !o && setCodes(null)}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>{t("Product codes")}</DialogTitle><DialogDescription>{t("What a partner calls a product, and how many of ours that is. A case GTIN of 12 units orders 12 and is answered in cases.")}</DialogDescription></DialogHeader>
          {codes && (
            <DialogBody className="space-y-3">
              <ul className="max-h-40 space-y-1 overflow-y-auto text-sm">
                {xrefs.length === 0 && <li className="text-muted-foreground">{t("No codes yet. Products are found by their barcode or SKU.")}</li>}
                {xrefs.map((x) => (
                  <li key={x.id} className="flex items-center gap-2"><span className="font-mono text-xs">{x.kind === "gtin" ? "GTIN" : t("Article")} {x.code}</span><span>→ {x.sku} × {x.unitsPer}</span><span className="text-xs text-muted-foreground">{x.partner ?? t("All partners")}</span>
                    <Button size="sm" variant="ghost" className="ml-auto" onClick={() => api.deleteEdiXref(x.id).then(load).catch(fail)}>{t("Remove")}</Button></li>
                ))}
              </ul>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("Partner")}>
                  <Select value={codes.partnerId} onValueChange={(x) => setCodes({ ...codes, partnerId: x })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">{t("All partners")}</SelectItem>{partners.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label={t("Kind")}>
                  <Select value={codes.kind} onValueChange={(x) => setCodes({ ...codes, kind: x as "gtin" | "buyer_sku" })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="gtin">GTIN</SelectItem><SelectItem value="buyer_sku">{t("Their article number")}</SelectItem></SelectContent>
                  </Select>
                </Field>
                <Field label={t("Their code")}><Input className="font-mono" value={codes.code} onChange={(e) => setCodes({ ...codes, code: e.target.value })} /></Field>
                <Field label={t("Our SKU")}><Input className="font-mono" value={codes.sku} onChange={(e) => setCodes({ ...codes, sku: e.target.value })} /></Field>
                <Field label={t("Our units per their unit")}><Input type="number" min={1} value={codes.unitsPer} onChange={(e) => setCodes({ ...codes, unitsPer: e.target.value })} /></Field>
              </div>
            </DialogBody>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCodes(null)}>{t("Close")}</Button>
            <Button disabled={!codes || !codes.code.trim() || !codes.sku.trim()} onClick={() => codes && api.addEdiXref({ partnerId: codes.partnerId === "all" ? null : codes.partnerId, kind: codes.kind, code: codes.code.trim(), sku: codes.sku.trim(), unitsPer: Math.max(1, Number(codes.unitsPer) || 1) }).then(() => { setCodes({ ...codes, code: "", sku: "", unitsPer: "1" }); load(); }).catch(fail)}>{t("Add code")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={upload !== null} onOpenChange={(o) => !o && setUpload(null)}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>{t("Upload an EDIFACT message")}</DialogTitle><DialogDescription>{t("Paste an interchange (UNB … UNZ): ORDERS, RECADV or CONTRL. It is processed exactly like one that arrives over the channel.")}</DialogDescription></DialogHeader>
          <DialogBody><textarea aria-label={t("EDIFACT message")} className="h-56 w-full rounded-md border bg-background p-2 font-mono text-xs" value={upload ?? ""} onChange={(e) => setUpload(e.target.value)} /></DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setUpload(null)}>{t("Cancel")}</Button>
            <Button disabled={(upload ?? "").trim().length < 10} onClick={() => api.uploadEdi(upload ?? "").then((r) => { toast.success(r.duplicate ? t("Already received") : r.orders.length ? t("Created orders: {orders}", { orders: r.orders.join(", ") }) : t("Processed")); setUpload(null); load(); }).catch((e) => { fail(e); load(); })}>{t("Process")}</Button>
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
