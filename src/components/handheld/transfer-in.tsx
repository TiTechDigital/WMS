"use client";

import * as React from "react";
import { useAuth } from "@/store/auth";
import { api, apiSession } from "@/lib/api-session";
import type { SiteTransfer } from "@/lib/api-client";
import { mine, queueOwner } from "@/lib/offline-queue";
import { BigButton, FlashLine, Qty, ScanBox, useFlash } from "./kit";
import { t } from "@/lib/i18n";

const CACHE = "wms.handheld.siteTransfers";
/** The last list this device saw, per person, so the trucks from other sites can still be received with no signal. */
const readCache = (who: string | null): SiteTransfer[] => { try { const c = JSON.parse(localStorage.getItem(CACHE) ?? "null") as { who: string; list: SiteTransfer[] } | null; return c && c.who === who ? c.list : []; } catch { return []; } };
const writeCache = (who: string | null, list: SiteTransfer[]) => { try { localStorage.setItem(CACHE, JSON.stringify({ who, list })); } catch { /* storage full: the list just will not be there offline */ } };
/** Transfers whose receipt is already waiting in this device's queue: not offered again. */
export const waitingReceipts = () => new Set(mine().map((c) => /^\/site-transfers\/([^/]+)\/receive$/.exec(c.path)?.[1]).filter(Boolean) as string[]);

/** Goods arriving from another site: pick the transfer, count what is on the pallet, say where it goes, book it in. Works with no signal. */
export function TransferInFlow() {
  const { can } = useAuth();
  const { flash, say, clear } = useFlash();
  const [list, setList] = React.useState<SiteTransfer[]>([]);
  const [fromCache, setFromCache] = React.useState(false);
  const [pick, setPick] = React.useState<SiteTransfer | null>(null);
  const [rows, setRows] = React.useState<Record<string, { received: number; damaged: number }>>({});
  const [where, setWhere] = React.useState<{ id: string; code: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const key = React.useRef("");
  const who = queueOwner();

  const load = React.useCallback(async () => {
    try {
      const r = (await api.siteTransfers()).transfers.filter((x) => x.status === "in_transit" && apiSession.siteIds.has(x.toCode));
      writeCache(who, r); setList(r); setFromCache(false);
    } catch { setList(readCache(who)); setFromCache(true); }
  }, [who]);
  React.useEffect(() => { void load(); }, [load]);

  if (!can("inbound.receive")) return <p role="alert" className="rounded-lg bg-warning-soft p-3 text-warning-text">{t("Your role cannot receive goods.")}</p>;
  const waiting = waitingReceipts();
  const open = list.filter((x) => !waiting.has(x.id));
  const places = pick ? (apiSession.locationIds.get(pick.toCode) ?? []).filter((l) => l.type !== "dock") : [];

  const choose = (x: SiteTransfer) => {
    setPick(x); clear(); key.current = api.newKey();
    setRows(Object.fromEntries(x.lines.map((l) => [l.id, { received: l.shipped, damaged: 0 }])));
    setWhere(null);
  };
  const bad = pick ? pick.lines.some((l) => { const r = rows[l.id]; return !r || r.received + r.damaged > l.shipped; }) : false;
  const missing = pick ? pick.lines.reduce((a, l) => a + Math.max(0, l.shipped - (rows[l.id]?.received ?? 0) - (rows[l.id]?.damaged ?? 0)), 0) : 0;

  async function book() {
    if (!pick || !where) return;
    setBusy(true);
    try {
      const r = await api.receiveSiteTransfer(pick.id, pick.lines.map((l) => ({ lineId: l.id, locationId: rows[l.id].received > 0 ? where.id : undefined, received: rows[l.id].received, damaged: rows[l.id].damaged })), key.current);
      const queued = (r as { queued?: boolean }).queued === true;
      say("done", queued ? t("{id} saved on this device. It is sent when the network is back.", { id: pick.number }) : t("{id} received", { id: pick.number }));
      setPick(null);
      if (queued) setList((l) => l.filter((x) => x.id !== pick.id)); else void load();
    } catch (e) { say("bad", (e as Error).message); } finally { setBusy(false); }
  }

  if (!pick) {
    return (
      <div className="space-y-3">
        <FlashLine flash={flash} />
        {fromCache && <p className="rounded-lg bg-warning-soft p-2 text-sm text-warning-text">{t("No connection: showing the list this device saved.")}</p>}
        <h2 className="text-sm font-semibold text-muted-foreground">{t("Coming from other sites")}</h2>
        {open.length === 0 && <p className="text-muted-foreground">{t("Nothing is on its way here.")}</p>}
        {open.map((x) => (
          <button key={x.id} type="button" onClick={() => choose(x)} data-testid={`hh-transfer-${x.number}`} className="w-full rounded-xl border-2 p-3 text-left active:bg-accent">
            <span className="block font-mono text-xl font-bold">{x.number}</span>
            <span className="block text-base text-muted-foreground">{x.fromCode} → {x.toCode} · {x.lines.reduce((a, l) => a + l.shipped, 0)} {t("units")}</span>
          </button>
        ))}
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <h2 className="font-mono text-2xl font-extrabold">{pick.number} <span className="text-base font-medium text-muted-foreground">{pick.fromCode} → {pick.toCode}</span></h2>
      {pick.lines.map((l) => {
        const r = rows[l.id] ?? { received: 0, damaged: 0 };
        return (
          <section key={l.id} className="space-y-2 rounded-xl border-2 p-3">
            <p className="font-mono text-lg font-bold">{l.sku} <span className="text-sm font-normal text-muted-foreground">{l.name} · {t("{n} shipped", { n: l.shipped })}</span></p>
            <div className="flex flex-wrap items-center gap-4">
              <div><p className="text-sm text-muted-foreground">{t("Received")}</p><Qty label={t("Received {sku}", { sku: l.sku })} value={r.received} min={0} max={l.shipped} onChange={(n) => setRows({ ...rows, [l.id]: { ...r, received: n } })} /></div>
              <div><p className="text-sm text-muted-foreground">{t("Damaged")}</p><Qty label={t("Damaged {sku}", { sku: l.sku })} value={r.damaged} min={0} max={l.shipped} onChange={(n) => setRows({ ...rows, [l.id]: { ...r, damaged: n } })} /></div>
            </div>
          </section>
        );
      })}
      <ScanBox prompt={t("Scan the shelf where it goes")} onScan={(code) => {
        const c = code.trim().toUpperCase(); const hit = places.find((p) => p.code.toUpperCase() === c);
        if (hit) { setWhere(hit); say("good", t("Put in {code}", { code: hit.code })); } else say("bad", t("{code} is not a shelf at {site}.", { code, site: pick.toCode }));
      }} />
      <FlashLine flash={flash} />
      {where && <p className="rounded-lg bg-success-soft p-2 text-lg font-bold text-success-text" data-testid="hh-transfer-where">{t("Put in {code}", { code: where.code })}</p>}
      {missing > 0 && <p role="status" className="rounded-lg bg-warning-soft p-2 text-sm text-warning-text">{t("{n} units missing: recorded on the transfer.", { n: missing })}</p>}
      <BigButton disabled={busy || bad || !where} onClick={() => void book()} data-testid="hh-transfer-book">{t("Book in")}</BigButton>
      <BigButton tone="secondary" onClick={() => setPick(null)}>{t("Back")}</BigButton>
    </div>
  );
}
