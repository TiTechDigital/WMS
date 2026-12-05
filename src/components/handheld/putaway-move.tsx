"use client";

import * as React from "react";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { suggestPutaway } from "@/lib/domain/putaway";
import { BigButton, FlashLine, Instruction, Qty, ScanBox, useFlash, useResolver } from "./kit";
import type { InventoryRecord } from "@/types";
import { byExpiry } from "@/lib/fefo";
import { formatDate } from "@/lib/format";
import { t } from "@/lib/i18n";

type Source = { kind: "stock"; rec: InventoryRecord } | { kind: "lpn"; id: string; fromCode: string; sku: string; quantity: number };

/**
 * Putaway and Move share one flow: scan what you hold, scan where it goes. Putaway starts from the stock waiting in staging and
 * dock locations and tells you where it should go; Move takes any stock or pallet to any location.
 */
export function MoveFlow({ mode }: { mode: "putaway" | "move" }) {
  const { inventory, locations, products, actions } = useWms();
  const { can } = useAuth();
  const resolve = useResolver();
  const { flash, say, clear } = useFlash();
  const [src, setSrc] = React.useState<Source | null>(null);
  const [qty, setQty] = React.useState(1);
  const [choices, setChoices] = React.useState<InventoryRecord[]>([]);

  const stagingCodes = new Set(locations.filter((l) => l.type === "staging" || l.type === "dock").map((l) => l.code));
  const movable = (r: InventoryRecord) => r.available > 0 && (!r.hold || r.hold === "available");
  const waiting = inventory.filter((r) => stagingCodes.has(r.locationCode) && movable(r));
  const allowed = can("transfer.create") && (mode === "move" || can("inbound.receive") || can("transfer.create"));
  if (!allowed) return <p role="alert" className="rounded-lg bg-warning-soft p-3 text-warning-text">{t("Your role cannot move stock.")}</p>;

  const choose = (rec: InventoryRecord) => { setSrc({ kind: "stock", rec }); setQty(rec.available); setChoices([]); say("good", `${rec.sku} · ${rec.locationCode}`); };
  const reset = () => { setSrc(null); setChoices([]); clear(); };

  const product = src?.kind === "stock" ? products.find((p) => p.id === src.rec.productId) : undefined;
  const suggestions = src?.kind === "stock" && product && mode === "putaway" ? suggestPutaway(product, qty, locations, inventory, 3) : [];

  const onSource = (code: string) => {
    const r = resolve(code);
    if (r.kind === "lpn") { setSrc({ kind: "lpn", id: r.lpn.id, fromCode: r.lpn.locationCode, sku: r.lpn.sku, quantity: r.lpn.quantity }); say("good", `${r.lpn.id} · ${r.lpn.sku}`); return; }
    if (r.kind === "product") {
      const recs = (mode === "putaway" ? waiting : inventory).filter((x) => x.productId === r.product.id && movable(x));
      if (!recs.length && inventory.some((x) => x.productId === r.product.id && x.available > 0 && x.hold && x.hold !== "available")) return say("bad", t("{sku} is on hold and cannot be moved.", { sku: r.product.sku }));
      if (!recs.length) return say("bad", mode === "putaway" ? t("{sku} is not waiting for putaway", { sku: r.product.sku }) : t("No available stock of {sku}", { sku: r.product.sku }));
      if (recs.length === 1) return choose(recs[0]);
      setChoices(byExpiry(recs)); return say("warn", t("{sku} is in {n} places. Choose one.", { sku: r.product.sku, n: recs.length }));
    }
    say("bad", t("Scan an item or a pallet, not “{code}”", { code }));
  };

  const onDestination = (code: string) => {
    if (!src) return;
    const r = resolve(code);
    if (r.kind !== "location") return say("bad", t("Scan a location label, not “{code}”", { code }));
    if (src.kind === "lpn") {
      if (src.fromCode === r.location.code) return say("bad", t("The pallet is already there."));
      actions.moveLpn(src.id, r.location.code);
      say("done", t("{id} moved to {code}", { id: src.id, code: r.location.code }));
      return reset();
    }
    const err = actions.moveStock(src.rec.id, r.location.code, qty) as string | undefined;
    if (err) return say("bad", err);
    const top = suggestions[0]?.location.code;
    say(mode === "putaway" && top && top !== r.location.code ? "warn" : "done", mode === "putaway" && top && top !== r.location.code ? t("Put away at {code} (not the suggested {top})", { code: r.location.code, top }) : t("{qty} × {sku} → {code}", { qty, sku: src.rec.sku, code: r.location.code }));
    reset();
  };

  if (!src) {
    return (
      <div className="space-y-3">
        <ScanBox prompt={mode === "putaway" ? t("Scan the item to put away") : t("Scan item or pallet to move")} onScan={onSource} />
        <FlashLine flash={flash} />
        {choices.map((c) => (
          <button key={c.id} type="button" onClick={() => choose(c)} className="w-full rounded-xl border-2 p-3 text-left active:bg-accent">
            <span className="block font-mono text-xl font-bold">{c.locationCode}</span>
            <span className="text-sm text-muted-foreground">{c.sku} · {t("lot")} {c.lot} · {c.available} {t("available")}{c.expiresAt ? ` · ${t("expires")} ${formatDate(c.expiresAt)}` : ""}</span>
          </button>
        ))}
        {mode === "putaway" && !choices.length && (
          <>
            <h2 className="text-sm font-semibold text-muted-foreground">{t("Waiting for putaway")} ({waiting.length})</h2>
            {waiting.length === 0 && <p className="text-muted-foreground">{t("Nothing is waiting in receiving or dock locations.")}</p>}
            {waiting.slice(0, 12).map((r) => (
              <button key={r.id} type="button" onClick={() => choose(r)} className="w-full rounded-xl border-2 p-3 text-left active:bg-accent">
                <span className="block font-mono text-xl font-bold">{r.sku}</span>
                <span className="text-sm text-muted-foreground">{r.productName} · {r.available} @ {r.locationCode}</span>
              </button>
            ))}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {src.kind === "stock" ? (
        <Instruction title={t("Moving from {code}", { code: src.rec.locationCode })} big={src.rec.sku} sub={`${src.rec.productName} · ${t("lot")} ${src.rec.lot}`} />
      ) : (
        <Instruction title={t("Moving pallet from {code}", { code: src.fromCode })} big={src.id} sub={`${src.sku} · ${src.quantity}`} />
      )}
      {src.kind === "stock" && <Qty value={qty} onChange={setQty} min={1} max={src.rec.available} label={t("Quantity to move")} />}
      {suggestions.length > 0 && (
        <section className="rounded-xl border-2 border-primary bg-primary/5 p-3" aria-label={t("Suggested locations")}>
          <p className="text-sm font-medium text-muted-foreground">{t("Put it at")}</p>
          <p className="font-mono text-4xl font-extrabold">{suggestions[0].location.code}</p>
          <p className="text-sm text-muted-foreground">{suggestions[0].reasons.join(" · ")}</p>
          {suggestions.slice(1).length > 0 && <p className="mt-1 text-sm">{t("Or")}: {suggestions.slice(1).map((s) => s.location.code).join(", ")}</p>}
        </section>
      )}
      <ScanBox prompt={t("Scan destination location")} onScan={onDestination} />
      <FlashLine flash={flash} />
      <BigButton tone="secondary" onClick={reset}>{t("Cancel")}</BigButton>
    </div>
  );
}
