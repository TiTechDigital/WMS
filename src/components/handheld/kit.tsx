"use client";

import * as React from "react";
import { Minus, Plus, ScanBarcode } from "lucide-react";
import { cn } from "@/lib/utils";
import { feedback, type Tone } from "@/lib/feedback";
import { scannerConfig } from "@/lib/scanner-config";
import { useWms } from "@/store/wms-store";
import { resolveScan, type Scanned } from "@/lib/scan-resolve";
import { t } from "@/lib/i18n";

export type Flash = { tone: "good" | "bad" | "warn"; text: string } | null;

/** The message line of a handheld screen: say something and sound the matching beep. */
export function useFlash() {
  const [flash, setFlash] = React.useState<Flash>(null);
  const say = React.useCallback((tone: Tone, text: string) => {
    feedback(tone);
    setFlash({ tone: tone === "done" ? "good" : tone, text });
  }, []);
  const clear = React.useCallback(() => setFlash(null), []);
  return { flash, say, clear };
}

export function FlashLine({ flash }: { flash: Flash }) {
  if (!flash) return <div className="min-h-[3.25rem]" aria-hidden />;
  return (
    <div role={flash.tone === "bad" ? "alert" : "status"} className={cn("min-h-[3.25rem] rounded-lg px-3 py-2 text-base font-semibold", flash.tone === "good" && "bg-success-soft text-success-text", flash.tone === "bad" && "bg-danger-soft text-danger-text", flash.tone === "warn" && "bg-warning-soft text-warning-text")}>
      {flash.text}
    </div>
  );
}

/** Resolves a scanned string against what this site knows. */
export function useResolver() {
  const { products, locations, lpns, orders } = useWms();
  return React.useCallback((raw: string): Scanned => resolveScan(raw, { products, locations, lpns, orders }), [products, locations, lpns, orders]);
}

/**
 * The scan box: always focused, so a handheld scanner (a keyboard to the browser) types straight into it. It honours the site's scanner
 * settings: a prefix is dropped and a Tab at the end of a scan counts as Enter.
 */
export function ScanBox({ prompt, onScan, disabled }: { prompt: string; onScan: (code: string) => void; disabled?: boolean }) {
  const ref = React.useRef<HTMLInputElement>(null);
  const [v, setV] = React.useState("");
  const send = () => {
    const cfg = scannerConfig();
    let code = v.trim();
    if (cfg.prefix && code.startsWith(cfg.prefix)) code = code.slice(cfg.prefix.length);
    setV("");
    if (code) onScan(code);
    ref.current?.focus();
  };
  React.useEffect(() => { if (!disabled) ref.current?.focus(); }, [disabled, prompt]);
  return (
    <form onSubmit={(e) => { e.preventDefault(); send(); }} className="space-y-1.5">
      <label htmlFor="hh-scan" className="flex items-center gap-2 text-lg font-bold"><ScanBarcode className="size-6" aria-hidden />{prompt}</label>
      <input
        id="hh-scan" ref={ref} value={v} disabled={disabled} autoFocus autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} inputMode="text"
        enterKeyHint="go" placeholder={t("Scan or type, then Enter")}
        onChange={(e) => setV(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Tab" && scannerConfig().suffix === "Tab" && v) { e.preventDefault(); send(); } }}
        onBlur={() => { if (!disabled) setTimeout(() => { const a = document.activeElement; if (!a || a === document.body) ref.current?.focus(); }, 50); }}
        className="h-14 w-full rounded-lg border-2 border-primary bg-background px-4 font-mono text-xl outline-none focus-visible:ring-4 focus-visible:ring-primary/30"
      />
    </form>
  );
}

/** Big numeric stepper. */
export function Qty({ value, onChange, min = 0, max, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string }) {
  const clamp = (n: number) => Math.max(min, Math.min(max ?? Infinity, Number.isFinite(n) ? Math.round(n) : min));
  return (
    <div className="flex items-center gap-3" role="group" aria-label={label}>
      <button type="button" className="grid size-14 place-items-center rounded-lg border-2 text-2xl active:bg-accent" aria-label={t("Less")} onClick={() => onChange(clamp(value - 1))}><Minus /></button>
      <input aria-label={label} inputMode="numeric" pattern="[0-9]*" value={value} onChange={(e) => onChange(clamp(Number(e.target.value.replace(/\D/g, "")) || 0))} className="h-14 w-28 rounded-lg border-2 text-center font-mono text-3xl font-bold outline-none focus-visible:ring-4 focus-visible:ring-primary/30" />
      <button type="button" className="grid size-14 place-items-center rounded-lg border-2 text-2xl active:bg-accent" aria-label={t("More")} onClick={() => onChange(clamp(value + 1))}><Plus /></button>
    </div>
  );
}

export function BigButton({ children, tone = "primary", ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: "primary" | "secondary" | "danger" }) {
  return (
    <button type="button" {...rest} className={cn("h-14 w-full rounded-lg px-4 text-lg font-bold transition active:scale-[0.99] disabled:opacity-50", tone === "primary" && "bg-primary text-primary-foreground", tone === "secondary" && "border-2 bg-background", tone === "danger" && "bg-danger text-white", rest.className)}>
      {children}
    </button>
  );
}

/** A big "where to go / what to take" card. */
export function Instruction({ title, big, sub }: { title: string; big: string; sub?: React.ReactNode }) {
  return (
    <section className="rounded-xl border-2 bg-card p-4" aria-live="polite">
      <p className="text-sm font-medium text-muted-foreground">{title}</p>
      <p className="break-all font-mono text-4xl font-extrabold leading-tight">{big}</p>
      {sub && <p className="mt-1 text-base text-muted-foreground">{sub}</p>}
    </section>
  );
}
