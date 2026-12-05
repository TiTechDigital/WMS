"use client";

import * as React from "react";
import { AlertTriangle, Camera, Check, Mic, MicOff, ChevronLeft, ChevronRight, MapPin, Minus, Pause, Play, Plus, ScanBarcode, SkipForward, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar } from "@/components/ui/avatar";
import { StatusBadge } from "@/components/shared/status-badge";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { listen, speak, voiceSupported } from "@/lib/voice-client";
import { parseVoiceCommand, promptFor } from "@/lib/domain/voice";
import { CameraScanner } from "@/components/shared/camera-scanner";
import { PRIORITY, TASK_STATUS } from "@/lib/status";
import { formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { PickTask } from "@/types";
import { t as tr, tx } from "@/lib/i18n";

/**
 * RF-style pick execution panel. Designed with large touch targets and a single
 * scan input so it can be lifted into a handheld/mobile client unchanged.
 */
/** A spoken or typed tail of the location label matches, ignoring dashes ("B 0 1" matches "…-B-01"). */
const locMatches = (code: string, tail: string) => code.toUpperCase().replace(/-/g, "").endsWith(tail.toUpperCase().replace(/-/g, ""));

export function PickConsole({ task }: { task: PickTask }) {
  const { actions, employees, products } = useWms();
  const { can } = useAuth();
  const canPick = can("pick.execute");
  const [camera, setCamera] = React.useState(false);
  const firstOpen = Math.max(0, task.lines.findIndex((l) => l.picked < l.quantity));
  const [idx, setIdx] = React.useState(firstOpen);
  const [locOk, setLocOk] = React.useState(false);
  const [qty, setQty] = React.useState(0);
  const [scan, setScan] = React.useState("");
  const [flash, setFlash] = React.useState<"ok" | "err" | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setIdx(Math.max(0, task.lines.findIndex((l) => l.picked < l.quantity)));
    setLocOk(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task.id]);

  const line = task.lines[idx];
  React.useEffect(() => {
    if (line) setQty(line.quantity - line.picked);
    setLocOk(false);
  }, [idx, line?.sku]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = task.lines.reduce((s, l) => s + l.quantity, 0);
  const picked = task.lines.reduce((s, l) => s + l.picked, 0);
  const done = task.status === "completed";
  const pickers = employees.filter((e) => e.role === "Picker" && e.status !== "off_shift" && e.status !== "on_leave");
  const barcode = products.find((p) => p.sku === line?.sku)?.barcode;

  const pulse = (k: "ok" | "err") => {
    setFlash(k);
    setTimeout(() => setFlash(null), 450);
  };

  const ensureStarted = () => {
    if (task.status === "queued" || task.status === "paused") actions.setTaskStatus(task.id, "in_progress");
  };

  const confirm = (amount: number) => {
    if (!line || !canPick) return;
    ensureStarted();
    const newPicked = Math.min(line.quantity, line.picked + amount);
    const res = actions.confirmPick(task.id, idx, newPicked);
    if (!res) return;
    const { completed } = res;
    pulse("ok");
    if (completed) {
      toast.success(tr("{id} complete", { id: task.id }), { description: tr("{orderId} released to packing", { orderId: task.orderId }) });
      return;
    }
    if (newPicked >= line.quantity) {
      const next = task.lines.findIndex((l, i) => i !== idx && l.picked < l.quantity);
      if (next >= 0) setIdx(next);
    }
  };

  const onScan = (e: React.FormEvent) => {
    e.preventDefault();
    const v = scan.trim();
    setScan("");
    handleScan(v);
  };

  const handleScan = (raw: string) => {
    const v = raw.trim().toUpperCase();
    if (!v || !line) return;
    if (v === line.locationCode.toUpperCase() || locMatches(line.locationCode, v)) {
      setLocOk(true);
      pulse("ok");
      return;
    }
    if (v === line.sku.toUpperCase() || v === barcode) {
      if (!locOk) {
        pulse("err");
        toast.error(tr("Scan the location first"), { description: tr("Expected {locationCode}", { locationCode: line.locationCode }) });
        return;
      }
      confirm(1);
      return;
    }
    pulse("err");
    toast.error(tr("Unrecognised scan"), { description: tr("“{v}” doesn't match location or SKU for this line", { v: v }) });
  };

  const shortPick = () => {
    if (!line) return;
    actions.log({ module: "Picking", action: "Short pick reported", entity: task.id, details: `${line.sku} at ${line.locationCode} — ${line.quantity - line.picked} missing`, severity: "warning", source: "RF Scanner" });
    toast.warning(tr("Short pick reported"), { description: tr("Inventory control notified to recount {locationCode}", { locationCode: line.locationCode }) });
    const next = task.lines.findIndex((l, i) => i > idx && l.picked < l.quantity);
    if (next >= 0) setIdx(next);
  };
  const skipLine = () => {
    const next = task.lines.findIndex((l, i) => i > idx && l.picked < l.quantity);
    const wrap = task.lines.findIndex((l, i) => i !== idx && l.picked < l.quantity);
    if (next >= 0) setIdx(next);
    else if (wrap >= 0) setIdx(wrap);
    else toast.info(tr("No other open lines"));
  };

  /* Hands-free picking: speak each line, listen for commands. The latest handlers are kept in a ref so the
     recogniser (started once) never calls stale closures. */
  const [voice, setVoice] = React.useState(false);
  const [heard, setHeard] = React.useState("");
  const onVoice = React.useRef<(t: string) => void>(() => undefined);
  onVoice.current = (text: string) => {
    setHeard(text);
    if (!line) return;
    const c = parseVoiceCommand(text);
    if (c.type === "location") { handleScan(c.value); speak(locMatches(line.locationCode, c.value) ? "Location confirmed. Say quantity." : "Wrong location"); }
    else if (c.type === "confirm") {
      if (!locOk) { speak("Check the location first."); return; }
      const want = line.quantity - line.picked;
      const q = c.qty ?? want;
      if (q < 1 || q > want) { speak(`Say a quantity from 1 to ${want}.`); return; }
      confirm(q);
      speak("Confirmed.");
    } else if (c.type === "short") {
      if (!locOk) { speak("Check the location first."); return; }
      if (c.qty > 0 && c.qty < line.quantity - line.picked) confirm(c.qty);
      shortPick();
      speak("Short pick reported.");
    } else if (c.type === "skip") { skipLine(); speak("Skipped."); }
    else if (c.type === "repeat") speak(promptFor(line));
    else speak("Say again.");
  };
  React.useEffect(() => {
    if (!voice) return;
    const stop = listen((t) => onVoice.current(t), (reason) => { setVoice(false); toast.error(tr("Voice picking stopped"), { description: reason === "not-allowed" ? tr("Microphone access was blocked.") : tr("Speech recognition: {reason}.", { reason: reason }) }); });
    return stop;
  }, [voice]);
  React.useEffect(() => { if (voice && line) speak(promptFor(line)); }, [voice, idx, line?.sku, line?.picked]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className={cn("overflow-hidden rounded-xl border bg-surface shadow-card transition-shadow", flash === "ok" && "ring-2 ring-success/50", flash === "err" && "ring-2 ring-danger/50")}>
      {/* Device header */}
      <div className="bg-sidebar px-5 py-4 text-white">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-base font-semibold">{task.id}</span>
              <StatusBadge map={TASK_STATUS} value={task.status} />
            </div>
            <div className="mt-0.5 text-xs text-sidebar-muted">
              {task.orderId} · {task.customerName} {tr("· Zone")} {task.zone} · {tx(task.type)} {tr("pick")}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 rounded-md border border-sidebar-border px-2 py-1 text-xs text-sidebar-foreground hover:bg-sidebar-accent">
                  {task.assigneeName ? <Avatar name={task.assigneeName} size="xs" /> : <UserPlus className="size-3.5" />}
                  {task.assigneeName ?? tr("Assign")}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-h-72 w-56 overflow-y-auto">
                <DropdownMenuLabel>{tr("Assign picker")}</DropdownMenuLabel>
                {pickers.map((p) => (
                  <DropdownMenuItem
                    key={p.id}
                    onSelect={() => {
                      actions.assignTask(task.id, p);
                      toast.success(tr("{id} assigned to {name}", { id: task.id, name: p.name }));
                    }}
                  >
                    <Avatar name={p.name} size="xs" />
                    <span className="flex-1">{p.name}</span>
                    <span className="text-2xs text-muted-foreground">{p.zone}</span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {!done &&
              (task.status === "in_progress" ? (
                <Button size="sm" variant="ghost" className="text-white hover:bg-sidebar-accent hover:text-white" onClick={() => actions.setTaskStatus(task.id, "paused")}>
                  <Pause /> {tr("Pause")}
                </Button>
              ) : (
                <Button size="sm" onClick={() => actions.setTaskStatus(task.id, "in_progress")}>
                  <Play /> {task.status === "paused" ? tr("Resume") : tr("Start")}
                </Button>
              ))}
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${(picked / total) * 100}%` }} />
          </div>
          <span className="text-xs tabular text-sidebar-foreground">
            {picked}/{total} {tr("units ·")} {task.lines.filter((l) => l.picked >= l.quantity).length}/{task.lines.length} {tr("lines")}
          </span>
        </div>
      </div>

      {done ? (
        <div className="flex flex-col items-center px-6 py-14 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-success-soft text-success-text">
            <Check className="size-6" />
          </span>
          <div className="mt-3 text-sm font-semibold">{tr("Task complete")}</div>
          <p className="mt-1 text-xs text-muted-foreground">{tr("All")} {total} {tr("units picked.")} {task.orderId} {tr("is waiting at the pack station.")}</p>
        </div>
      ) : (
        line && (
          <div className="space-y-4 p-5">
            {/* Current line */}
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>
                {tr("Line")} {idx + 1} {tr("of")} {task.lines.length}
              </span>
              <div className="flex gap-1">
                <Button variant="ghost" size="icon-sm" disabled={idx === 0} onClick={() => setIdx(idx - 1)} aria-label={tr("Previous line")}>
                  <ChevronLeft />
                </Button>
                <Button variant="ghost" size="icon-sm" disabled={idx === task.lines.length - 1} onClick={() => setIdx(idx + 1)} aria-label={tr("Next line")}>
                  <ChevronRight />
                </Button>
              </div>
            </div>
            <div className={cn("rounded-lg border-2 p-4 transition-colors", locOk ? "border-success/60 bg-success-soft/40" : "border-dashed border-primary/40 bg-primary-soft/40")}>
              <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                <MapPin className="size-3" /> {tr("Go to location")} {locOk && <Badge tone="success" className="ml-1">{tr("Verified")}</Badge>}
              </div>
              <div className="mt-1 font-mono text-3xl font-semibold tracking-tight">{line.locationCode}</div>
            </div>
            <div className="grid grid-cols-[1fr_auto] items-end gap-4">
              <div className="min-w-0">
                <div className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{tr("Pick item")}</div>
                <div className="mt-1 truncate text-base font-semibold">{line.productName}</div>
                <div className="font-mono text-xs text-muted-foreground">
                  {line.sku} · {barcode}
                </div>
              </div>
              <div className="text-right">
                <div className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">{tr("Qty")}</div>
                <div className="text-3xl font-semibold tabular">
                  {line.picked}
                  <span className="text-lg text-muted-foreground">/{line.quantity}</span>
                  <span className="ml-1 text-xs font-normal text-muted-foreground">{line.uom}</span>
                </div>
              </div>
            </div>

            <form onSubmit={onScan} className="relative">
              <ScanBarcode className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
              <input
                ref={inputRef}
                value={scan}
                onChange={(e) => setScan(e.target.value)}
                placeholder={locOk ? tr("Scan item barcode or SKU…") : tr("Scan location label…")}
                className="h-12 w-full rounded-lg border-2 border-input bg-surface pl-11 pr-24 font-mono text-sm outline-none focus:border-primary"
                aria-label={tr("Scan input")}
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-2xs text-muted-foreground">{tr("Enter ↵")}</span>
            </form>
            <div className="flex flex-wrap gap-1.5 text-2xs text-muted-foreground">
              <Button type="button" variant="secondary" size="sm" onClick={() => setCamera(true)}>
                <Camera /> {tr("Scan with camera")}
              </Button>
              <span>{tr("Simulate scan:")}</span>
              <button type="button" className="rounded border px-2 py-1 font-mono hover:bg-accent" onClick={() => { setScan(line.locationCode); inputRef.current?.focus(); }}>
                {line.locationCode}
              </button>
              <button type="button" className="rounded border px-2 py-1 font-mono hover:bg-accent" onClick={() => { setScan(line.sku); inputRef.current?.focus(); }}>
                {line.sku}
              </button>
            </div>

            {voice && <p role="status" className="rounded-md border bg-subtle px-3 py-2 text-xs">{tr("Listening. Say “location 0 1 0 1”, “ready”, a number, “short three”, “skip” or “repeat”.")}{heard && <> {tr("Heard:")} <strong>{heard}</strong></>}</p>}
            {voiceSupported() && (
              <Button type="button" variant={voice ? "default" : "secondary"} size="sm" onClick={() => setVoice((v) => !v)} aria-pressed={voice} className="self-start">
                {voice ? <MicOff /> : <Mic />} {voice ? tr("Stop voice") : tr("Voice picking")}
              </Button>
            )}
            <div className="flex items-center gap-2">
              <div className="flex items-center rounded-lg border">
                <Button variant="ghost" size="xl" className="px-4" onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label={tr("Decrease")}>
                  <Minus />
                </Button>
                <span className="w-12 text-center text-lg font-semibold tabular">{qty}</span>
                <Button variant="ghost" size="xl" className="px-4" onClick={() => setQty((q) => Math.min(line.quantity - line.picked, q + 1))} aria-label={tr("Increase")}>
                  <Plus />
                </Button>
              </div>
              <Button size="xl" className="flex-1" disabled={!canPick || line.picked >= line.quantity} onClick={() => confirm(qty)}>
                <Check /> {tr("Confirm")} {qty}
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="secondary"
                size="lg"
                onClick={() => shortPick()}
              >
                <AlertTriangle /> {tr("Short pick")}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => skipLine()}
              >
                <SkipForward /> {tr("Skip line")}
              </Button>
            </div>
          </div>
        )
      )}

      {/* Line list */}
      <div className="border-t">
        {task.lines.map((l, i) => {
          const complete = l.picked >= l.quantity;
          return (
            <button key={l.sku + l.locationCode} onClick={() => setIdx(i)} className={cn("flex w-full items-center gap-3 border-b px-5 py-2.5 text-left last:border-0 hover:bg-subtle", i === idx && !done && "bg-primary-soft/50")}>
              <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold", complete ? "border-success bg-success text-white" : i === idx ? "border-primary text-primary" : "text-muted-foreground")}>
                {complete ? <Check className="size-3" strokeWidth={3} /> : i + 1}
              </span>
              <span className="w-36 shrink-0 font-mono text-xs">{l.locationCode}</span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{l.productName}</span>
              <span className="text-xs tabular text-muted-foreground">
                {l.picked}/{l.quantity}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex items-center justify-between border-t bg-subtle px-5 py-2 text-2xs text-muted-foreground">
        <span>
          <Badge tone={PRIORITY[task.priority].tone}>{tx(PRIORITY[task.priority].label)}</Badge> {tr("· due")} {formatRelative(task.dueAt)}
        </span>
        <span>{task.cart ?? tr("No cart")}</span>
      </div>
      <CameraScanner open={camera} onOpenChange={setCamera} onScan={handleScan} />
      {!canPick && (
        <p role="note" className="border-t px-5 py-2 text-xs text-muted-foreground">
          {tr("Your role is read-only here. Picking needs the Operator role or higher.")}
        </p>
      )}
    </div>
  );
}
