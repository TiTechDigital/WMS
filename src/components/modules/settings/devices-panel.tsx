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
import type { DeviceCommand, DeviceConfigDto, DeviceRow, PrintJobRow } from "@/lib/api-client";
import { useAuth } from "@/store/auth";
import { feedback, feedbackPrefs, setFeedbackPrefs } from "@/lib/feedback";
import { scannerConfig, setScannerConfig, type ScannerConfig } from "@/lib/scanner-config";
import { DEFAULT_RULES, saveHandheldRules, useHandheldRules, type HandheldRules } from "@/lib/handheld-rules";
import { LabelDesigner } from "./label-designer";
import { AutomationCard } from "./automation-card";
import { printConfig, setPrintConfig, type PrintConfig } from "@/lib/print";
import { createWedgeDetector } from "@/lib/wedge";
import { detectScanner, type Detected, type KeyEvt } from "@/lib/scanner-detect";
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
      <RulesCard />
      <LabelDesigner />
      {API_MODE && <RegistryCard />}
      {API_MODE && <AutomationCard />}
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
  const [detecting, setDetecting] = React.useState(false);
  const [scans, setScans] = React.useState<KeyEvt[][]>([]);
  const burst = React.useRef<KeyEvt[]>([]);
  const idle = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const found: Detected | null = scans.length >= 2 ? detectScanner(scans) : null;
  const onDetectKey = (e: React.KeyboardEvent) => {
    if (e.key === "Tab" || e.key === "Enter") e.preventDefault();
    if (e.key === "Shift" || e.key === "Control" || e.key === "Alt") return;
    burst.current.push({ key: e.key, t: performance.now() });
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(() => { const b = burst.current; burst.current = []; if (b.length) setScans((x) => [...x, b]); }, 400);
  };
  const WARN: Record<Detected["warnings"][number], string> = {
    "no-end-key": t("The scanner sent no Enter or Tab after the code. Set it to add one in its configuration."),
    "mixed-end-keys": t("The scans ended with different keys. Scan again."),
    "looks-typed": t("This looks like typing, not a scanner. Use the scanner."),
    "too-short": t("A code was very short. Scan real barcodes."),
  };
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
          <div className="mt-3 space-y-2 rounded-md border p-3">
            <p className="text-sm font-medium">{t("Detect my scanner")}</p>
            {!detecting ? (
              <Button variant="secondary" size="sm" onClick={() => { setScans([]); burst.current = []; setDetecting(true); }}>{t("Start detection")}</Button>
            ) : (
              <>
                <Input autoFocus readOnly placeholder={scans.length === 0 ? t("Scan a barcode…") : scans.length === 1 ? t("Now scan a different barcode…") : t("Done")} data-testid="scanner-detect" onKeyDown={onDetectKey} />
                {found && (
                  <div className="space-y-2 text-sm" data-testid="scanner-detect-result">
                    <p>{t("Found")}: {t("ends with")} <b>{found.config.suffix}</b>, {found.config.prefix ? <>{t("starts with")} <b className="font-mono">{found.config.prefix}</b></> : t("no prefix")}, {t("slowest gap")} <b>{found.slowestGapMs} ms</b>.</p>
                    {found.warnings.map((w) => <p key={w} role="alert" className="text-warning-text">{WARN[w]}</p>)}
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => { upd(found.config); setDetecting(false); toast.success(t("Scanner settings saved")); }}>{t("Use these settings")}</Button>
                      <Button size="sm" variant="ghost" onClick={() => setScans([])}>{t("Try again")}</Button>
                    </div>
                  </div>
                )}
                {!found && scans.length === 0 && <p className="text-xs text-muted-foreground">{t("Click the box, then scan two different barcodes.")}</p>}
                <Button size="sm" variant="ghost" onClick={() => setDetecting(false)}>{t("Cancel")}</Button>
              </>
            )}
          </div>
          {got && <p role="status" className="mt-2 text-sm" data-testid="scanner-test-result"><ScanBarcode className="mr-1 inline size-4" aria-hidden />{t("Read")} <b className="font-mono">{got.code}</b> {t("in")} {got.ms} ms</p>}
        </div>
      </CardContent>
    </Card>
  );
}

function RulesCard() {
  const { can } = useAuth();
  const rules = useHandheldRules();
  const admin = !API_MODE || can("settings.edit");
  const upd = (p: Partial<HandheldRules>) => saveHandheldRules(p).then(() => toast.success(t("Handheld rules saved"))).catch((e: Error) => toast.error(e.message));
  return (
    <Card>
      <CardHeader title={t("Handheld rules")} description={t("What the handheld flows ask of people at this company.")} />
      <CardContent className="space-y-3">
        <label className="flex items-center justify-between gap-3 text-sm"><span>{t("Scan the shelf label before picking from it")}</span><Switch disabled={!admin} checked={rules.confirmLocation} onCheckedChange={(v) => upd({ confirmLocation: v })} aria-label={t("Confirm location before picking")} /></label>
        <label className="flex items-center justify-between gap-3 text-sm"><span>{t("A short pick must say why")}</span><Switch disabled={!admin} checked={rules.shortPickReason} onCheckedChange={(v) => upd({ shortPickReason: v })} aria-label={t("Require a reason for short picks")} /></label>
        <Field label={t("First expired, first out")} hint={t("When a scanned label shows a later expiry than other usable stock of the same item.")}>
          <Select value={rules.fefo ?? DEFAULT_RULES.fefo} onValueChange={(v) => upd({ fefo: v as HandheldRules["fefo"] })} disabled={!admin}>
            <SelectTrigger aria-label={t("First expired, first out")}><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="off">{t("Off")}</SelectItem><SelectItem value="warn">{t("Warn")}</SelectItem><SelectItem value="block">{t("Refuse")}</SelectItem></SelectContent>
          </Select>
        </Field>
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
  const [draft, setDraft] = React.useState({ kind: "handheld" as "handheld" | "printer" | "agent", name: "", host: "", port: "9100", agentId: "" });
  const [policy, setPolicy] = React.useState(false);
  const [cfgFor, setCfgFor] = React.useState<DeviceRow | null>(null);
  const [cfg, setCfg] = React.useState<DeviceConfigDto>({});
  const [jobs, setJobs] = React.useState<PrintJobRow[]>([]);
  const [code, setCode] = React.useState<string | null>(null);
  const load = React.useCallback(() => {
    if (admin) { api.devicePolicy().then((p) => setPolicy(p.requireEnrolledHandhelds)).catch(() => undefined); api.printJobs().then((r) => setJobs(r.jobs)).catch(() => undefined); }
    return api.devices().then((r) => setRows(r.devices)).catch(() => undefined);
  }, [admin]);
  React.useEffect(() => { void load(); }, [load]);
  const fail = (e: unknown) => toast.error((e as Error).message);
  const agents = rows.filter((d) => d.kind === "agent");
  const kindLabel = (k: DeviceRow["kind"]) => k === "handheld" ? t("Handheld") : k === "agent" ? t("Print agent") : t("Printer");
  return (
    <Card>
      <CardHeader title={t("Registered devices")} description={t("Handhelds enrol with a one-time code and check in every minute; switching one off locks it. Network printers are used by the server.")}
        actions={admin ? <Button size="sm" onClick={() => { setDraft({ kind: "handheld", name: "", host: "", port: "9100", agentId: "" }); setCode(null); setOpen(true); }}><Plus /> {t("Add device")}</Button> : undefined} />
      <CardContent className="space-y-2">
        {admin && (
          <label className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
            <span>{t("Only enrolled handhelds may make changes from the handheld screens")}</span>
            <Switch checked={policy} onCheckedChange={(v) => api.setDevicePolicy({ requireEnrolledHandhelds: v }).then(() => setPolicy(v)).catch(fail)} aria-label={t("Require enrolled handhelds")} />
          </label>
        )}
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("No devices registered yet.")}</p>}
        {rows.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
            <span className="font-medium">{d.name}</span>
            <Badge tone="neutral">{kindLabel(d.kind)}</Badge>
            {!d.active && <Badge tone="danger">{t("Switched off")}</Badge>}
            {d.kind !== "printer" && (d.enrolledAt ? <span className="text-xs text-muted-foreground">{t("seen")} {d.lastSeenAt ? formatRelative(d.lastSeenAt) : "—"}</span> : d.awaitingEnrollment ? <Badge tone="warning">{t("Waiting for code")}</Badge> : <Badge tone="neutral">{t("Not enrolled")}</Badge>)}
            {d.kind === "handheld" && d.health?.battery !== undefined && <Badge tone={d.health.battery < 20 && !d.health.charging ? "danger" : "neutral"}>{t("Battery")} {d.health.battery}%{d.health.charging ? " ⚡" : ""}</Badge>}
            {d.kind === "printer" && admin && <span className="font-mono text-xs text-muted-foreground">{d.host}:{d.port}{d.agentId ? ` · ${t("via")} ${agents.find((a) => a.id === d.agentId)?.name ?? "?"}` : ""}</span>}
            {admin && (
              <span className="ml-auto flex gap-1">
                {d.kind === "handheld" && <Button size="sm" variant="ghost" onClick={() => { setCfgFor(d); setCfg(d.config ?? {}); }}>{t("Settings")}</Button>}
                {d.kind === "handheld" && d.enrolledAt && (
                  <Select value="" onValueChange={(v) => api.sendDeviceCommand(d.id, v as DeviceCommand).then(() => { toast.success(t("Sent. The device will do this at its next check-in.")); void load(); }).catch(fail)}>
                    <SelectTrigger className="h-8 w-28" aria-label={`${t("Send a command")} ${d.name}`}><SelectValue placeholder={t("Command")} /></SelectTrigger>
                    <SelectContent><SelectItem value="reload">{t("Reload the app")}</SelectItem><SelectItem value="signout">{t("Sign out")}</SelectItem><SelectItem value="wipe">{t("Wipe local data")}</SelectItem></SelectContent>
                  </Select>
                )}
                {d.kind === "handheld" && d.command && <Badge tone="warning">{t("Waiting: {c}", { c: d.command })}</Badge>}
                {d.kind !== "printer" && <Button size="sm" variant="ghost" onClick={() => api.reenrollDevice(d.id).then((r) => { setCode(r.enrollmentCode); setOpen(true); void load(); }).catch(fail)}>{t("New code")}</Button>}
                <Button size="sm" variant="ghost" onClick={() => api.updateDevice(d.id, { active: !d.active }).then(load).catch(fail)}>{d.active ? t("Switch off") : t("Switch on")}</Button>
                <Button size="sm" variant="ghost" onClick={() => api.deleteDevice(d.id).then(load).catch(fail)}>{t("Remove")}</Button>
              </span>
            )}
          </div>
        ))}
        {admin && jobs.length > 0 && (
          <div className="pt-2">
            <h3 className="mb-1 text-sm font-semibold">{t("Recent labels through a print agent")}</h3>
            <ul className="space-y-1 text-sm" data-testid="print-jobs">
              {jobs.slice(0, 6).map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-2"><span className="font-medium">{j.printer}</span><Badge tone={j.status === "printed" ? "success" : j.status === "failed" ? "danger" : "warning"}>{j.status === "printed" ? t("Printed") : j.status === "failed" ? t("Failed") : t("Waiting")}</Badge><span className="text-xs text-muted-foreground">{formatRelative(j.createdAt)}{j.error ? ` · ${j.error}` : ""}</span></li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      <Dialog open={!!cfgFor} onOpenChange={(o) => { if (!o) setCfgFor(null); }}>
        <DialogContent size="sm">
          <DialogHeader><DialogTitle>{t("Settings for {name}", { name: cfgFor?.name ?? "" })}</DialogTitle><DialogDescription>{t("Sent to the device at its next check-in. Leave a field alone to keep the device's own value.")}</DialogDescription></DialogHeader>
          <DialogBody className="space-y-3">
            <Field label={t("Key that ends a scan")}>
              <Select value={cfg.scanner?.suffix ?? "keep"} onValueChange={(v) => setCfg({ ...cfg, scanner: { ...cfg.scanner, ...(v === "keep" ? { suffix: undefined } : { suffix: v as "Enter" | "Tab" }) } })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="keep">{t("Keep the device's own")}</SelectItem><SelectItem value="Enter">Enter</SelectItem><SelectItem value="Tab">Tab</SelectItem></SelectContent>
              </Select>
            </Field>
            <Field label={t("Prefix to ignore")}><Input value={cfg.scanner?.prefix ?? ""} maxLength={4} className="font-mono" onChange={(e) => setCfg({ ...cfg, scanner: { ...cfg.scanner, prefix: e.target.value } })} /></Field>
            <Field label={t("Send labels to")}>
              <Select value={cfg.print?.mode ?? "keep"} onValueChange={(v) => setCfg({ ...cfg, print: { ...cfg.print, ...(v === "keep" ? { mode: undefined } : { mode: v as "download" | "browser-print" | "server" }) } })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="keep">{t("Keep the device's own")}</SelectItem><SelectItem value="download">{t("A file (download)")}</SelectItem><SelectItem value="browser-print">{t("Zebra Browser Print on this device")}</SelectItem><SelectItem value="server">{t("A network printer, through the server")}</SelectItem></SelectContent>
              </Select>
            </Field>
            {cfg.print?.mode === "server" && (
              <Field label={t("Network printer")}>
                <Select value={cfg.print.printerId ?? ""} onValueChange={(v) => setCfg({ ...cfg, print: { ...cfg.print, printerId: v } })}>
                  <SelectTrigger><SelectValue placeholder={t("Choose a printer")} /></SelectTrigger>
                  <SelectContent>{rows.filter((r) => r.kind === "printer" && r.active).map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
            )}
            <label className="flex items-center justify-between gap-3 text-sm"><span>{t("Vibrate on scans (phones and handhelds)")}</span><Switch checked={cfg.feedback?.vibrate ?? true} onCheckedChange={(v) => setCfg({ ...cfg, feedback: { ...cfg.feedback, vibrate: v } })} aria-label={t("Vibrate on scans")} /></label>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setCfgFor(null)}>{t("Cancel")}</Button>
            <Button onClick={() => {
              const clean = JSON.parse(JSON.stringify(cfg)) as DeviceConfigDto; // drops the fields left alone
              if (cfgFor) api.setDeviceConfig(cfgFor.id, clean).then(() => { toast.success(t("Settings saved")); setCfgFor(null); void load(); }).catch(fail);
            }}>{t("Save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{code ? t("Enrolment code") : t("Add device")}</DialogTitle>
            <DialogDescription>{code ? t("Type this on the handheld (or give it to the print agent) within an hour. It works once.") : t("Register a handheld, a network label printer, or a print agent that prints for printers the server cannot reach.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {code ? <p className="text-center font-mono text-4xl font-extrabold tracking-widest" data-testid="enroll-code">{code}</p> : (
              <>
                <Field label={t("Type")}>
                  <Select value={draft.kind} onValueChange={(v) => setDraft({ ...draft, kind: v as "handheld" | "printer" | "agent" })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="handheld">{t("Handheld")}</SelectItem><SelectItem value="printer">{t("Network printer")}</SelectItem><SelectItem value="agent">{t("Print agent")}</SelectItem></SelectContent>
                  </Select>
                </Field>
                <Field label={t("Name")} required><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder={draft.kind === "handheld" ? "RF-01" : draft.kind === "agent" ? "AGENT-DOCK" : "ZB-RECV-01"} /></Field>
                {draft.kind === "printer" && (
                  <>
                    <Field label={t("Local address")} hint="192.168.1.50" required><Input value={draft.host} onChange={(e) => setDraft({ ...draft, host: e.target.value })} className="font-mono" /></Field>
                    <Field label={t("Port")}><Input value={draft.port} onChange={(e) => setDraft({ ...draft, port: e.target.value })} className="font-mono" /></Field>
                    {agents.length > 0 && (
                      <Field label={t("Reached through")} hint={t("Choose a print agent when the server cannot reach this printer itself.")}>
                        <Select value={draft.agentId || "direct"} onValueChange={(v) => setDraft({ ...draft, agentId: v === "direct" ? "" : v })}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="direct">{t("The server directly")}</SelectItem>{agents.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </Field>
                    )}
                  </>
                )}
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{code ? t("Done") : t("Cancel")}</Button>
            {!code && <Button disabled={!draft.name.trim()} onClick={() => api.createDevice({ kind: draft.kind, name: draft.name.trim(), ...(draft.kind === "printer" ? { host: draft.host.trim(), port: Number(draft.port) || 9100, agentId: draft.agentId || null } : {}) }).then((r) => { void load(); if (r.enrollmentCode) setCode(r.enrollmentCode); else setOpen(false); }).catch(fail)}>{t("Add")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
