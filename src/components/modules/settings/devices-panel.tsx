"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus, Printer, ScanBarcode, Volume2 } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { api, API_MODE } from "@/lib/api-session";
import type { DeviceRow } from "@/lib/api-client";
import { useAuth } from "@/store/auth";
import { feedback, feedbackPrefs, setFeedbackPrefs } from "@/lib/feedback";
import { scannerConfig, setScannerConfig, type ScannerConfig } from "@/lib/scanner-config";
import { printConfig, setPrintConfig, type PrintConfig } from "@/lib/print";
import { createWedgeDetector } from "@/lib/wedge";
import { locationLabelZpl } from "@/lib/domain/labels";
import { usePrint } from "@/hooks/use-print";
import { formatRelative } from "@/lib/format";
import { t } from "@/lib/i18n";

/** Scanner, sound, label printer and registered devices. The first three belong to this browser; the device list belongs to the company. */
export function DevicesPanel() {
  return (
    <div className="mt-4 grid max-w-4xl gap-4">
      <ScannerCard />
      <SoundCard />
      <PrintCard />
      {API_MODE && <RegistryCard />}
    </div>
  );
}

function ScannerCard() {
  const [cfg, setCfg] = React.useState<ScannerConfig>(scannerConfig());
  const [got, setGot] = React.useState<{ code: string; ms: number } | null>(null);
  const upd = (p: Partial<ScannerConfig>) => { const n = { ...cfg, ...p }; setCfg(n); setScannerConfig(p); };
  // The test box listens with the settings being edited, so a scanner can be tried before it is used on the floor.
  const detector = React.useMemo(() => {
    let started = 0;
    const det = createWedgeDetector({ ...cfg, onScan: (code) => { setGot({ code, ms: Math.max(1, Date.now() - started) }); started = 0; } });
    return { key: (k: string) => { if (!started) started = Date.now(); return det.key(k); }, reset: () => { started = 0; det.reset(); } };
  }, [cfg]);
  return (
    <Card>
      <CardHeader title={t("Barcode scanner")} description={t("How scanners connected to this device end a scan. Scanner models differ, so try yours here.")} />
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label={t("Key that ends a scan")}>
          <Select value={cfg.suffix} onValueChange={(v) => upd({ suffix: v as "Enter" | "Tab" })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="Enter">Enter</SelectItem><SelectItem value="Tab">Tab</SelectItem></SelectContent>
          </Select>
        </Field>
        <Field label={t("Prefix to ignore")} hint={t("Characters the scanner sends before the code. Leave empty if none.")}>
          <Input value={cfg.prefix} onChange={(e) => upd({ prefix: e.target.value })} maxLength={4} className="font-mono" />
        </Field>
        <Field label={t("Slowest gap between keys (ms)")} hint={t("Raise it if a slow scanner is not recognised.")}>
          <Input type="number" min={20} max={500} value={cfg.maxGapMs} onChange={(e) => upd({ maxGapMs: Math.min(500, Math.max(20, Number(e.target.value) || 60)) })} />
        </Field>
        <Field label={t("Shortest code (characters)")}>
          <Input type="number" min={2} max={20} value={cfg.minLength} onChange={(e) => upd({ minLength: Math.min(20, Math.max(2, Number(e.target.value) || 4)) })} />
        </Field>
        <div className="sm:col-span-2">
          <Field label={t("Test box")} hint={t("Click here and scan a barcode. The result shows how it was read.")}>
            <Input readOnly placeholder={t("Scan here…")} data-testid="scanner-test" onKeyDown={(e) => { if (e.key === "Tab" && cfg.suffix === "Tab") e.preventDefault(); detector.key(e.key); }} onBlur={() => detector.reset()} />
          </Field>
          {got && <p role="status" className="mt-2 text-sm" data-testid="scanner-test-result"><ScanBarcode className="mr-1 inline size-4" aria-hidden />{t("Read")} <b className="font-mono">{got.code}</b> {t("in")} {got.ms} ms</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function SoundCard() {
  const [p, setP] = React.useState(feedbackPrefs());
  const upd = (x: Partial<typeof p>) => { setP({ ...p, ...x }); setFeedbackPrefs(x); };
  return (
    <Card>
      <CardHeader title={t("Sound and vibration")} description={t("A high beep for a good scan, a low double buzz for a wrong one.")} />
      <CardContent className="space-y-3">
        <label className="flex items-center justify-between gap-3 text-sm"><span>{t("Beep on scans")}</span><Switch checked={p.sound} onCheckedChange={(v) => upd({ sound: v })} aria-label={t("Beep on scans")} /></label>
        <label className="flex items-center justify-between gap-3 text-sm"><span>{t("Vibrate on scans (phones and handhelds)")}</span><Switch checked={p.vibrate} onCheckedChange={(v) => upd({ vibrate: v })} aria-label={t("Vibrate on scans")} /></label>
        <div className="flex gap-2"><Button variant="secondary" size="sm" onClick={() => feedback("good")}><Volume2 /> {t("Good scan")}</Button><Button variant="secondary" size="sm" onClick={() => feedback("bad")}>{t("Wrong scan")}</Button></div>
      </CardContent>
    </Card>
  );
}

function PrintCard() {
  const print = usePrint();
  const [cfg, setCfg] = React.useState<PrintConfig>(printConfig());
  const [printers, setPrinters] = React.useState<DeviceRow[]>([]);
  React.useEffect(() => { if (API_MODE) api.devices().then((r) => setPrinters(r.devices.filter((d) => d.kind === "printer" && d.active))).catch(() => undefined); }, []);
  const upd = (p: Partial<PrintConfig>) => { setCfg({ ...cfg, ...p }); setPrintConfig(p); };
  return (
    <Card>
      <CardHeader title={t("Label printing")} description={t("Where labels go when you press Print on this device.")} />
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label={t("Send labels to")}>
          <Select value={cfg.mode} onValueChange={(v) => upd({ mode: v as PrintConfig["mode"] })}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="download">{t("A file (download)")}</SelectItem>
              <SelectItem value="browser-print">{t("Zebra Browser Print on this device")}</SelectItem>
              {API_MODE && <SelectItem value="server">{t("A network printer, through the server")}</SelectItem>}
            </SelectContent>
          </Select>
        </Field>
        {cfg.mode === "browser-print" && (
          <Field label={t("Browser Print address")} hint={t("Zebra Browser Print runs on this computer or handheld and listens here.")}>
            <Input value={cfg.agentUrl} onChange={(e) => upd({ agentUrl: e.target.value })} className="font-mono" />
          </Field>
        )}
        {cfg.mode === "server" && (
          <Field label={t("Network printer")} hint={t("The server must be able to reach the printer's local address (a server inside your network).")}>
            <Select value={cfg.printerId ?? ""} onValueChange={(v) => upd({ printerId: v })}>
              <SelectTrigger><SelectValue placeholder={t("Choose a printer")} /></SelectTrigger>
              <SelectContent>{printers.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
        )}
        <div className="sm:col-span-2"><Button variant="secondary" onClick={() => void print(locationLabelZpl("TEST-LABEL-01"), "test-label.zpl")}><Printer /> {t("Print a test label")}</Button></div>
      </CardContent>
    </Card>
  );
}

function RegistryCard() {
  const { can } = useAuth();
  const admin = can("settings.edit");
  const [rows, setRows] = React.useState<DeviceRow[]>([]);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ kind: "handheld" as "handheld" | "printer", name: "", host: "", port: "9100" });
  const [code, setCode] = React.useState<string | null>(null);
  const load = React.useCallback(() => api.devices().then((r) => setRows(r.devices)).catch(() => undefined), []);
  React.useEffect(() => { void load(); }, [load]);
  const fail = (e: unknown) => toast.error((e as Error).message);
  return (
    <Card>
      <CardHeader title={t("Registered devices")} description={t("Handhelds enrol with a one-time code and check in every minute; switching one off locks it. Network printers are used by the server.")}
        actions={admin ? <Button size="sm" onClick={() => { setDraft({ kind: "handheld", name: "", host: "", port: "9100" }); setCode(null); setOpen(true); }}><Plus /> {t("Add device")}</Button> : undefined} />
      <CardContent className="space-y-2">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("No devices registered yet.")}</p>}
        {rows.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <span className="font-medium">{d.name}</span>
            <Badge tone="neutral">{d.kind === "handheld" ? t("Handheld") : t("Printer")}</Badge>
            {!d.active && <Badge tone="danger">{t("Switched off")}</Badge>}
            {d.kind === "handheld" && (d.enrolledAt ? <span className="text-xs text-muted-foreground">{t("seen")} {d.lastSeenAt ? formatRelative(d.lastSeenAt) : "—"}</span> : d.awaitingEnrollment ? <Badge tone="warning">{t("Waiting for code")}</Badge> : <Badge tone="neutral">{t("Not enrolled")}</Badge>)}
            {d.kind === "printer" && admin && <span className="font-mono text-xs text-muted-foreground">{d.host}:{d.port}</span>}
            {admin && (
              <span className="ml-auto flex gap-1">
                {d.kind === "handheld" && <Button size="sm" variant="ghost" onClick={() => api.reenrollDevice(d.id).then((r) => { setCode(r.enrollmentCode); setOpen(true); void load(); }).catch(fail)}>{t("New code")}</Button>}
                <Button size="sm" variant="ghost" onClick={() => api.updateDevice(d.id, { active: !d.active }).then(load).catch(fail)}>{d.active ? t("Switch off") : t("Switch on")}</Button>
                <Button size="sm" variant="ghost" onClick={() => api.deleteDevice(d.id).then(load).catch(fail)}>{t("Remove")}</Button>
              </span>
            )}
          </div>
        ))}
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{code ? t("Enrolment code") : t("Add device")}</DialogTitle>
            <DialogDescription>{code ? t("Type this on the handheld within an hour. It works once.") : t("Register a handheld or a network label printer.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {code ? <p className="text-center font-mono text-4xl font-extrabold tracking-widest" data-testid="enroll-code">{code}</p> : (
              <>
                <Field label={t("Type")}>
                  <Select value={draft.kind} onValueChange={(v) => setDraft({ ...draft, kind: v as "handheld" | "printer" })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="handheld">{t("Handheld")}</SelectItem><SelectItem value="printer">{t("Network printer")}</SelectItem></SelectContent>
                  </Select>
                </Field>
                <Field label={t("Name")} required><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={draft.kind === "handheld" ? "RF-01" : "ZB-RECV-01"} /></Field>
                {draft.kind === "printer" && (
                  <>
                    <Field label={t("Local address")} hint="192.168.1.50" required><Input value={draft.host} onChange={(e) => setDraft({ ...draft, host: e.target.value })} className="font-mono" /></Field>
                    <Field label={t("Port")}><Input value={draft.port} onChange={(e) => setDraft({ ...draft, port: e.target.value })} className="font-mono" /></Field>
                  </>
                )}
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{code ? t("Done") : t("Cancel")}</Button>
            {!code && <Button disabled={!draft.name.trim()} onClick={() => api.createDevice({ kind: draft.kind, name: draft.name.trim(), ...(draft.kind === "printer" ? { host: draft.host.trim(), port: Number(draft.port) || 9100 } : {}) }).then((r) => { void load(); if (r.enrollmentCode) setCode(r.enrollmentCode); else setOpen(false); }).catch(fail)}>{t("Add")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
