"use client";

import * as React from "react";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { BigButton, FlashLine, Instruction, Qty, ScanBox, useFlash, useResolver } from "./kit";
import { formatDate } from "@/lib/format";
import { t } from "@/lib/i18n";

/** Receiving: choose the ASN, scan each item, confirm the quantity, then complete the receipt. */
export function ReceiveFlow() {
  const { inbound, actions } = useWms();
  const { can } = useAuth();
  const resolve = useResolver();
  const { flash, say, clear } = useFlash();
  const [asnId, setAsnId] = React.useState<string | null>(null);
  const [sku, setSku] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(1);
  const [damaged, setDamaged] = React.useState(false);
  const [info, setInfo] = React.useState<{ lot?: string; expiry?: string } | null>(null);
  const [finishing, setFinishing] = React.useState(false);

  const open = inbound.filter((s) => s.status === "arrived" || s.status === "receiving" || s.status === "expected");
  const asn = inbound.find((s) => s.id === asnId) ?? null;
  const allowed = can("inbound.receive");

  // Completing a receipt moves the ASN through its remaining stages; each step is one store update.
  React.useEffect(() => {
    if (!finishing || !asn) return;
    if (asn.status === "completed") { setFinishing(false); say("done", t("Receipt {id} completed", { id: asn.id })); setAsnId(null); setSku(null); return; }
    actions.advanceInbound(asn.id);
  }, [finishing, asn?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!allowed) return <p role="alert" className="rounded-lg bg-warning-soft p-3 text-warning-text">{t("Your role cannot receive goods.")}</p>;

  if (!asn) {
    const pick = (id: string) => { setAsnId(id); clear(); };
    return (
      <div className="space-y-3">
        <ScanBox prompt={t("Scan ASN, PO or tracking number")} onScan={(code) => {
          const c = code.trim().toUpperCase();
          const hit = inbound.find((s) => [s.id, s.poNumber, s.trackingNumber].some((x) => x?.toUpperCase() === c));
          if (hit) { pick(hit.id); say("good", hit.id); } else say("bad", t("No receipt matches “{code}”.", { code }));
        }} />
        <FlashLine flash={flash} />
        <h2 className="text-sm font-semibold text-muted-foreground">{t("Open receipts")}</h2>
        {open.length === 0 && <p className="text-muted-foreground">{t("Nothing to receive right now.")}</p>}
        {open.map((s) => (
          <button key={s.id} type="button" onClick={() => pick(s.id)} className="w-full rounded-xl border-2 p-3 text-left active:bg-accent">
            <span className="block font-mono text-xl font-bold">{s.id}</span>
            <span className="block text-sm text-muted-foreground">{s.supplierName} · {s.lines.length} {t("lines")} · {s.dock ?? t("no dock yet")}</span>
          </button>
        ))}
      </div>
    );
  }

  const line = asn.lines.find((l) => l.sku === sku) ?? null;
  const totalExp = asn.lines.reduce((n, l) => n + l.expected, 0), totalRec = asn.lines.reduce((n, l) => n + l.received, 0);
  const confirm = () => {
    if (!line || pending < 1) return;
    const received = line.received + pending;
    actions.updateInboundLine(asn.id, line.sku, received, line.damaged + (damaged ? pending : 0));
    if (received > line.expected) say("warn", t("{sku}: {n} more than expected", { sku: line.sku, n: received - line.expected }));
    else say(received === line.expected ? "done" : "good", t("{sku}: {received} of {expected} received", { sku: line.sku, received, expected: line.expected }));
    setPending(1); setDamaged(false); setSku(null); setInfo(null);
  };
  return (
    <div className="space-y-3">
      <Instruction title={`${asn.supplierName} · ${asn.poNumber}`} big={asn.id} sub={t("{n} of {total} units received", { n: totalRec, total: totalExp })} />
      <ScanBox prompt={t("Scan item")} onScan={(code) => {
        const r = resolve(code);
        if (r.kind !== "product") return say("bad", t("Not an item: “{code}”", { code }));
        const l = asn.lines.find((x) => x.productId === r.product.id);
        if (!l) return say("bad", t("{sku} is not on this receipt", { sku: r.product.sku }));
        if (r.expiry && r.expiry < new Date().toISOString().slice(0, 10)) return say("bad", t("{sku} expired on {date}. Do not receive.", { sku: l.sku, date: formatDate(r.expiry) }));
        if (r.badCheckDigit) say("warn", t("Check digit of this barcode is wrong. Check the label."));
        else say("good", `${l.sku} · ${l.productName}`);
        setInfo(r.lot || r.expiry ? { lot: r.lot, expiry: r.expiry } : null);
        setPending((p) => (sku === l.sku ? p + 1 : r.quantity ?? 1));
        setSku(l.sku);
      }} />
      <FlashLine flash={flash} />
      {line && (
        <section className="space-y-3 rounded-xl border-2 p-3">
          <p className="font-mono text-2xl font-extrabold">{line.sku}</p>
          <p className="text-muted-foreground">{line.productName} · {t("{received} of {expected} so far", { received: line.received, expected: line.expected })}</p>
          {info && <p className="text-sm">{info.lot && <>{t("Lot")} <b className="font-mono">{info.lot}</b> </>}{info.expiry && <>· {t("expires")} <b>{formatDate(info.expiry)}</b></>}</p>}
          <Qty value={pending} onChange={setPending} min={1} label={t("Quantity received")} />
          <label className="flex items-center gap-3 text-base"><input type="checkbox" className="size-6" checked={damaged} onChange={(e) => setDamaged(e.target.checked)} />{t("These units are damaged")}</label>
          <BigButton onClick={confirm}>{t("Add {n} to receipt", { n: pending })}</BigButton>
        </section>
      )}
      <ul className="space-y-1 text-sm">
        {asn.lines.map((l) => (
          <li key={l.sku} className="flex items-center justify-between rounded-lg border px-3 py-2"><span className="font-mono">{l.sku}</span><span className={l.received >= l.expected ? "font-bold text-success-text" : ""}>{l.received}/{l.expected}</span></li>
        ))}
      </ul>
      <BigButton tone="secondary" disabled={totalRec === 0 || finishing} onClick={() => setFinishing(true)}>{finishing ? t("Completing…") : t("Complete receipt")}</BigButton>
      <BigButton tone="secondary" onClick={() => { setAsnId(null); setSku(null); clear(); }}>{t("Choose another receipt")}</BigButton>
    </div>
  );
}
