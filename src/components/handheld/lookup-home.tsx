"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDownToLine, Building2, ClipboardCheck, MapPinned, MoveRight, PackageCheck, ScanSearch, Truck } from "lucide-react";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { API_MODE } from "@/lib/api-session";
import { FlashLine, ScanBox, useFlash, useResolver, type Flash } from "./kit";
import { useMyTasks } from "./pick-count";
import type { Scanned } from "@/lib/scan-resolve";
import { formatDate } from "@/lib/format";
import { byExpiry } from "@/lib/fefo";
import { t } from "@/lib/i18n";

/** The task a person should do next, by urgency: urgent picks, then trucks being unloaded, putaway, other picks, counts. */
export function nextTask(d: { picks: number; urgentPick: boolean; receipts: number; waiting: number; counts: number }): { href: string; label: string } | null {
  if (d.urgentPick) return { href: "/handheld/pick", label: t("Urgent pick") };
  if (d.receipts) return { href: "/handheld/receive", label: t("Receive a delivery") };
  if (d.waiting) return { href: "/handheld/putaway", label: t("Put stock away") };
  if (d.picks) return { href: "/handheld/pick", label: t("Pick an order") };
  if (d.counts) return { href: "/handheld/count", label: t("Count stock") };
  return null;
}

import { PinSetup } from "./lock";

export function HandheldHome() {
  const { inbound, cycleCounts, inventory, locations } = useWms();
  const { can } = useAuth();
  const queue = useMyTasks().ranked.map((r) => r.task);
  const receipts = inbound.filter((s) => s.status === "arrived" || s.status === "receiving").length;
  const staging = new Set(locations.filter((l) => l.type === "staging" || l.type === "dock").map((l) => l.code));
  const waiting = inventory.filter((r) => staging.has(r.locationCode) && r.available > 0).length;
  const counts = cycleCounts.filter((c) => c.status === "scheduled" || c.status === "in_progress").length;
  const next = nextTask({ picks: queue.length, urgentPick: queue[0]?.priority === "urgent", receipts, waiting, counts });
  const tiles: { href: string; label: string; n?: number; icon: React.ElementType; ok: boolean }[] = [
    { href: "/handheld/receive", label: t("Receive"), n: receipts, icon: Truck, ok: can("inbound.receive") },
    { href: "/handheld/transfer-in", label: t("From other sites"), icon: Building2, ok: can("inbound.receive") && API_MODE },
    { href: "/handheld/putaway", label: t("Putaway"), n: waiting, icon: ArrowDownToLine, ok: can("transfer.create") },
    { href: "/handheld/pick", label: t("Pick"), n: queue.length, icon: PackageCheck, ok: can("pick.execute") },
    { href: "/handheld/count", label: t("Count"), n: counts, icon: ClipboardCheck, ok: can("inventory.adjust") },
    { href: "/handheld/move", label: t("Move"), icon: MoveRight, ok: can("transfer.create") },
    { href: "/handheld/lookup", label: t("Look up"), icon: ScanSearch, ok: true },
  ];
  return (
    <div className="space-y-3">
      <PinSetup />
      {next ? (
        <Link href={next.href} data-testid="next-task" className="flex items-center gap-3 rounded-xl bg-primary p-4 text-primary-foreground active:scale-[0.99]">
          <MapPinned className="size-8" aria-hidden />
          <span><span className="block text-sm opacity-90">{t("Next task")}</span><span className="block text-xl font-extrabold">{next.label}</span></span>
        </Link>
      ) : <p className="rounded-xl border-2 p-4 text-lg font-semibold">{t("Nothing waiting. Well done.")}</p>}
      <div className="grid grid-cols-2 gap-3">
        {tiles.map(({ href, label, n, icon: Icon, ok }) => (
          <Link key={href} href={ok ? href : "#"} aria-disabled={!ok} className={`relative flex min-h-28 flex-col items-center justify-center gap-1 rounded-xl border-2 p-3 text-lg font-bold active:bg-accent ${ok ? "" : "pointer-events-none opacity-40"}`}>
            <Icon className="size-8" aria-hidden />{label}
            {n ? <span className="absolute right-2 top-2 grid min-w-7 place-items-center rounded-full bg-primary px-1.5 text-sm text-primary-foreground">{n}</span> : null}
          </Link>
        ))}
      </div>
    </div>
  );
}

function Card({ r }: { r: Scanned }) {
  const { inventory } = useWms();
  if (r.kind === "product") {
    const recs = byExpiry(inventory.filter((x) => x.productId === r.product.id));
    return (
      <div className="space-y-1 rounded-xl border-2 p-3">
        <p className="font-mono text-2xl font-extrabold">{r.product.sku}</p><p>{r.product.name}</p>
        {(r.lot || r.expiry) && <p className="text-sm">{r.lot && <>{t("Lot")} <b className="font-mono">{r.lot}</b> </>}{r.expiry && <>· {t("expires")} <b>{formatDate(r.expiry)}</b></>}</p>}
        <ul className="mt-2 space-y-1 text-sm">{recs.map((x) => <li key={x.id} className="flex justify-between rounded border px-2 py-1"><span className="font-mono">{x.locationCode}</span><span>{x.available} {t("available")} · {x.total} {t("on hand")}{x.expiresAt ? ` · ${t("expires")} ${formatDate(x.expiresAt)}` : ""}</span></li>)}</ul>
        {recs.length === 0 && <p className="text-muted-foreground">{t("No stock at this site.")}</p>}
      </div>
    );
  }
  if (r.kind === "location") {
    const recs = inventory.filter((x) => x.locationCode === r.location.code);
    return (
      <div className="space-y-1 rounded-xl border-2 p-3">
        <p className="font-mono text-2xl font-extrabold">{r.location.code}</p><p className="text-muted-foreground">{r.location.type} · {r.location.status}</p>
        <ul className="mt-2 space-y-1 text-sm">{recs.map((x) => <li key={x.id} className="flex justify-between rounded border px-2 py-1"><span className="font-mono">{x.sku}</span><span>{x.total}</span></li>)}</ul>
        {recs.length === 0 && <p className="text-muted-foreground">{t("Empty.")}</p>}
      </div>
    );
  }
  if (r.kind === "lpn") return <div className="space-y-1 rounded-xl border-2 p-3"><p className="font-mono text-2xl font-extrabold">{r.lpn.id}</p><p>{r.lpn.sku} × {r.lpn.quantity}</p><p className="text-muted-foreground">{r.lpn.locationCode} · {t("lot")} {r.lpn.lot}</p></div>;
  if (r.kind === "order") return <div className="space-y-1 rounded-xl border-2 p-3"><p className="font-mono text-2xl font-extrabold">{r.order.id}</p><p>{r.order.customerName}</p><p className="text-muted-foreground">{r.order.status.replace(/_/g, " ")}</p></div>;
  return null;
}

export function LookupFlow() {
  const resolve = useResolver();
  const { flash, say } = useFlash();
  const [r, setR] = React.useState<Scanned | null>(null);
  return (
    <div className="space-y-3">
      <ScanBox prompt={t("Scan anything")} onScan={(code) => { const x = resolve(code); setR(x); if (x.kind === "unknown") say("bad", t("Unknown code “{code}”", { code })); else say("good", x.kind); }} />
      <FlashLine flash={flash as Flash} />
      {r && <Card r={r} />}
    </div>
  );
}
