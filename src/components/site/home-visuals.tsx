import { CloudOff, RefreshCw, ScanLine, Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Drawn in code, not screenshots: they stay sharp at any size and never go stale.
 * The data is demonstration data, and the pages that use them say so.
 */

const ROWS = [
  { loc: "A-01-03", sku: "Vite zincata M8×40", qty: "1.240", state: "ok" },
  { loc: "A-01-04", sku: "Rondella piana M8", qty: "3.500", state: "ok" },
  { loc: "B-02-01", sku: "Staffa angolare 40", qty: "86", state: "low" },
  { loc: "B-02-02", sku: "Cerniera inox 60", qty: "412", state: "ok" },
  { loc: "C-04-07", sku: "Pannello MDF 18 mm", qty: "27", state: "ok" },
] as const;

export function ProductMock({ className }: { className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-xl border border-white/10 bg-surface text-foreground shadow-2xl ring-1 ring-black/5", className)} role="img" aria-label="Esempio della schermata delle giacenze per ubicazione">
      <div className="flex items-center gap-1.5 border-b border-border bg-subtle px-3 py-2">
        <span className="size-2.5 rounded-full bg-danger/70" /><span className="size-2.5 rounded-full bg-warning/80" /><span className="size-2.5 rounded-full bg-success/70" />
        <span className="ml-3 truncate text-2xs text-muted-foreground">Giacenze · Magazzino Novara</span>
      </div>
      <div className="grid grid-cols-3 gap-2 border-b border-border p-3">
        {[["Ubicazioni", "1.482"], ["Articoli", "6.310"], ["Da riordinare", "14"]].map(([k, v]) => (
          <div key={k} className="rounded-md bg-muted px-2.5 py-2">
            <p className="text-2xs text-muted-foreground">{k}</p>
            <p className="text-base font-semibold tabular-nums sm:text-lg">{v}</p>
          </div>
        ))}
      </div>
      <table className="w-full text-left text-xs">
        <thead className="text-2xs uppercase tracking-wide text-muted-foreground">
          <tr><th className="px-3 py-2 font-medium">Ubicazione</th><th className="px-3 py-2 font-medium">Articolo</th><th className="px-3 py-2 text-right font-medium">Qtà</th><th className="hidden px-3 py-2 font-medium sm:table-cell">Stato</th></tr>
        </thead>
        <tbody className="divide-y divide-border">
          {ROWS.map((r) => (
            <tr key={r.loc}>
              <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px]">{r.loc}</td>
              <td className="px-3 py-2">{r.sku}</td>
              <td className="px-3 py-2 text-right tabular-nums">{r.qty}</td>
              <td className="hidden px-3 py-2 sm:table-cell">
                {r.state === "low"
                  ? <span className="rounded-full bg-warning-soft px-2 py-0.5 text-2xs font-medium text-warning-text">Scorta bassa</span>
                  : <span className="rounded-full bg-success-soft px-2 py-0.5 text-2xs font-medium text-success-text">Disponibile</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PhoneMock({ className }: { className?: string }) {
  return (
    <div className={cn("mx-auto w-[220px] rounded-[2rem] border-[6px] border-slate-800 bg-slate-900 p-1 shadow-2xl", className)} role="img" aria-label="Esempio del palmare durante un prelievo, con operazioni in attesa di sincronizzazione">
      <div className="overflow-hidden rounded-[1.5rem] bg-surface text-foreground">
        <div className="flex items-center justify-between bg-warning-soft px-3 py-1.5 text-2xs font-medium text-warning-text">
          <span className="inline-flex items-center gap-1"><CloudOff className="size-3" /> Senza rete</span>
          <span className="inline-flex items-center gap-1"><RefreshCw className="size-3" /> 3 in coda</span>
        </div>
        <div className="space-y-3 p-3">
          <div>
            <p className="text-2xs uppercase tracking-wide text-muted-foreground">Prelievo 2/5</p>
            <p className="font-mono text-2xl font-semibold tracking-tight">B-02-01</p>
          </div>
          <div className="rounded-lg border border-border p-2.5">
            <p className="text-xs font-medium">Staffa angolare 40</p>
            <p className="mt-0.5 text-2xs text-muted-foreground">Preleva <b className="text-foreground">12 pz</b></p>
          </div>
          <div className="flex items-center gap-2 rounded-lg bg-primary px-3 py-3 text-primary-foreground">
            <ScanLine className="size-5" /><span className="text-sm font-medium">Scansiona il codice</span>
          </div>
          <p className="flex items-center gap-1.5 text-2xs text-success-text"><Check className="size-3.5" /> Prelievo 1/5 salvato sul dispositivo</p>
        </div>
      </div>
    </div>
  );
}
