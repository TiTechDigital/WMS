"use client";

import * as React from "react";
import { Camera, Mic, MicOff, SkipForward } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CameraScanner } from "@/components/shared/camera-scanner";
import { listen, speak, voiceSupported } from "@/lib/voice-client";
import { parseVoiceCommand, promptFor } from "@/lib/domain/voice";
import { useHandheldRules } from "@/lib/handheld-rules";
import type { PickWaveLine } from "@/lib/api-client";
import { t } from "@/lib/i18n";

type Reason = "not_found" | "damaged" | "location_empty" | "other";
/** A spoken or typed tail of the location label matches, ignoring dashes ("B 0 1" matches "…-B-01"). */
export const locMatches = (code: string, tail: string) => code.toUpperCase().replace(/-/g, "").endsWith(tail.toUpperCase().replace(/-/g, ""));

/**
 * One line at a time, in walking order, for a handheld or a phone: scan the location, scan the item (each scan is one unit) or say the
 * quantity, confirm. Works with a wedge scanner (keyboard + Enter), the camera, or voice. Large targets, one input.
 */
export function WaveHandheld({ lines, onPick, busy }: { lines: PickWaveLine[]; onPick: (line: PickWaveLine, quantity: number, shortReason?: Reason) => Promise<void>; busy: boolean }) {
  const rules = useHandheldRules();
  const [skipped, setSkipped] = React.useState<string[]>([]);
  const [locOk, setLocOk] = React.useState(false);
  const [qty, setQty] = React.useState<string | null>(null);
  const [scan, setScan] = React.useState("");
  const [camera, setCamera] = React.useState(false);
  const [voice, setVoice] = React.useState(false);
  const [reason, setReason] = React.useState<Reason>("not_found");
  const [heard, setHeard] = React.useState("");

  const open = lines.filter((l) => l.picked < l.quantity);
  const line = open.find((l) => !skipped.includes(l.inventoryId)) ?? open[0];
  const want = line ? line.quantity - line.picked : 0;
  const n = Math.max(0, Math.min(want, Math.floor(Number(qty ?? want)) || 0));
  const ready = locOk || !rules.confirmLocation;
  React.useEffect(() => { setLocOk(false); setQty(null); }, [line?.inventoryId]);

  const commit = async (units: number, why?: Reason) => {
    if (!line) return;
    await onPick(line, line.picked + units, why);
    setLocOk(false); setQty(null);
  };
  const skip = () => { if (line) setSkipped((s) => [...s.filter((x) => x !== line.inventoryId), line.inventoryId]); };
  const handleScan = (raw: string) => {
    const v = raw.trim().toUpperCase();
    if (!v || !line) return;
    if (v === line.location.toUpperCase() || locMatches(line.location, v)) { setLocOk(true); speak(t("Location confirmed.")); return; }
    if (v === line.sku.toUpperCase() || (line.barcode && v === line.barcode.toUpperCase())) {
      if (!ready) { toast.error(t("Scan the location first"), { description: line.location }); return; }
      setQty(String(Math.min(want, (qty === null ? 0 : n) + 1)));
      return;
    }
    toast.error(t("Unrecognised scan"), { description: v });
  };
  const onSubmit = (e: React.FormEvent) => { e.preventDefault(); const v = scan; setScan(""); handleScan(v); };

  const onVoice = React.useRef<(text: string) => void>(() => undefined);
  onVoice.current = (text: string) => {
    setHeard(text);
    if (!line) return;
    const c = parseVoiceCommand(text);
    if (c.type === "location") { handleScan(c.value); }
    else if (c.type === "confirm") {
      if (!ready) { speak("Check the location first."); return; }
      const q = c.qty ?? want;
      if (q < 1 || q > want) { speak(`Say a quantity from 1 to ${want}.`); return; }
      void commit(q).then(() => speak("Confirmed."));
    } else if (c.type === "short") {
      if (!ready) { speak("Check the location first."); return; }
      void commit(Math.min(c.qty, want), "not_found").then(() => { skip(); speak("Short pick reported."); });
    } else if (c.type === "skip") { skip(); speak("Skipped."); }
    else if (c.type === "repeat") speak(promptFor({ locationCode: line.location, quantity: line.quantity, picked: line.picked, sku: line.sku }));
    else speak("Say again.");
  };
  React.useEffect(() => {
    if (!voice) return;
    return listen((x) => onVoice.current(x), (why) => { setVoice(false); toast.error(t("Voice picking stopped"), { description: why === "not-allowed" ? t("Microphone access was blocked.") : t("Speech recognition is not available.") }); });
  }, [voice]);
  React.useEffect(() => { if (voice && line) speak(promptFor({ locationCode: line.location, quantity: line.quantity, picked: line.picked, sku: line.sku })); }, [voice, line?.inventoryId, line?.picked]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!line) return <p className="rounded-md border bg-success/10 p-4 text-sm font-medium">{t("Everything in this list is picked.")}</p>;
  return (
    <div className="space-y-3 rounded-xl border-2 border-primary/40 bg-surface p-4">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{t("Stop")} {line.step} · {open.length} {t("left")}</span>
        <span className="flex gap-2">
          {voiceSupported() && <Button size="sm" variant={voice ? "default" : "outline"} onClick={() => setVoice((v) => !v)} aria-pressed={voice}>{voice ? <Mic /> : <MicOff />} {t("Voice")}</Button>}
          <Button size="sm" variant="outline" onClick={() => setCamera(true)}><Camera /> {t("Camera")}</Button>
        </span>
      </div>
      <div className="text-center">
        <div className="text-xs uppercase text-muted-foreground">{t("Go to")}</div>
        <div className={`font-mono text-3xl font-bold ${ready ? "text-success" : ""}`}>{line.location}</div>
        <div className="mt-2 text-lg font-semibold">{t("Pick")} {want} × {line.sku}</div>
        <div className="text-sm text-muted-foreground">{line.name}</div>
        <div className="mt-1 text-xs text-muted-foreground">{line.parts.map((p) => `${p.order} ×${p.quantity}`).join(" · ")}</div>
      </div>
      <form onSubmit={onSubmit} className="flex gap-2">
        <Input autoFocus value={scan} onChange={(e) => setScan(e.target.value)} placeholder={ready ? t("Scan the item") : t("Scan the location")} aria-label={t("Scan")} className="h-12 text-lg" />
        <Button type="submit" variant="outline" className="h-12">{t("OK")}</Button>
      </form>
      {heard && voice && <p className="text-xs text-muted-foreground">{t("Heard")}: “{heard}”</p>}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-sm">{t("Quantity")}
          <Input className="h-12 w-24 text-lg" inputMode="numeric" value={qty ?? String(want)} onChange={(e) => setQty(e.target.value)} aria-label={t("Quantity")} /></label>
        <Button className="h-12 flex-1" disabled={busy || !ready || n < 1} onClick={() => commit(n)}>{t("Confirm pick")}</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={skip}><SkipForward /> {t("Skip")}</Button>
        <Select value={reason} onValueChange={(v) => setReason(v as Reason)}>
          <SelectTrigger className="w-44" aria-label={t("Reason")}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="not_found">{t("Not found")}</SelectItem>
            <SelectItem value="damaged">{t("Damaged")}</SelectItem>
            <SelectItem value="location_empty">{t("Location empty")}</SelectItem>
            <SelectItem value="other">{t("Other")}</SelectItem>
          </SelectContent>
        </Select>
        <Button variant="outline" disabled={busy || !ready} onClick={() => commit(Math.min(n, want - 1), reason).then(skip)}>{t("Report short")}</Button>
        {line.picked > 0 && <Badge tone="neutral">{line.picked}/{line.quantity}</Badge>}
      </div>
      <CameraScanner open={camera} onOpenChange={setCamera} onScan={handleScan} />
    </div>
  );
}
