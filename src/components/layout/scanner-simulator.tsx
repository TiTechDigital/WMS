"use client";

import * as React from "react";
import { ScanBarcode } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useWms } from "@/store/wms-store";
import { simulateScan } from "@/lib/wedge";
import { t } from "@/lib/i18n";

/**
 * Lets you try a barcode scanner without owning one. It types the code like a scanner does: into the field that had focus
 * when you opened it (a pick console scan box, a search box), or onto the page, which opens the lookup.
 */
export function ScannerSimulator() {
  const { products, orders, locations } = useWms();
  const [open, setOpen] = React.useState(false);
  const [code, setCode] = React.useState("");
  const target = React.useRef<Element | null>(null);
  const samples = React.useMemo(() => [
    ...products.slice(0, 2).flatMap((p) => [p.sku, p.barcode]),
    ...orders.slice(0, 1).map((o) => o.id),
    ...locations.filter((l) => l.type !== "dock").slice(0, 2).map((l) => l.code),
  ].filter(Boolean), [products, orders, locations]);

  const scan = (value: string) => {
    const v = value.trim();
    if (!v) return;
    setOpen(false);
    const el = target.current;
    // Wait for the dialog to close and give focus back, then "type".
    setTimeout(() => simulateScan(v, el && document.contains(el) ? el : null), 80);
  };

  return (
    <>
      <Button
        variant="ghost" size="icon" aria-label={t("Scanner simulator")} title={t("Scanner simulator")} data-testid="scanner-simulator"
        onMouseDown={(e) => { target.current = document.activeElement; e.preventDefault(); }}
        onClick={() => { if (!target.current) target.current = document.activeElement; setOpen(true); }}
      >
        <ScanBarcode className="size-4" aria-hidden />
      </Button>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) target.current = target.current; }}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{t("Scanner simulator")}</DialogTitle>
            <DialogDescription>{t("Test scanning without a scanner. The code is typed the way a handheld scanner types it.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            <form onSubmit={(e) => { e.preventDefault(); scan(code); }} className="flex gap-2">
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder={t("SKU, barcode, order or location")} aria-label={t("Code to scan")} autoFocus />
              <Button type="submit" disabled={!code.trim()}>{t("Scan")}</Button>
            </form>
            <div className="flex flex-wrap gap-1.5">
              {samples.map((s) => (
                <button key={s} type="button" className="rounded border px-2 py-1 font-mono text-xs hover:bg-accent" onClick={() => scan(s)}>{s}</button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("With a field in focus (for example the pick console scan box) the code goes there. Otherwise it opens the search, like a real scan.")}</p>
          </DialogBody>
        </DialogContent>
      </Dialog>
    </>
  );
}
