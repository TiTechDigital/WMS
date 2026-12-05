"use client";

import * as React from "react";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { BigButton, FlashLine, Instruction, Qty, ScanBox, useFlash, useResolver } from "./kit";
import type { CycleCount, PickTask } from "@/types";
import { useHandheldRules } from "@/lib/handheld-rules";
import { olderStock } from "@/lib/fefo";
import { rankTasksFor } from "@/lib/domain/work-assignment";
import { formatDate } from "@/lib/format";
import { t } from "@/lib/i18n";

const norm = (s: string) => s.toUpperCase().replace(/-/g, "");
const locMatches = (code: string, scanned: string) => norm(code) === norm(scanned) || norm(code).endsWith(norm(scanned));
const PRIO = { urgent: 0, high: 1, normal: 2, low: 3 } as const;

export function pickQueue(tasks: PickTask[]) {
  return tasks.filter((x) => x.status !== "completed").sort((a, b) => PRIO[a.priority] - PRIO[b.priority] || a.dueAt.localeCompare(b.dueAt));
}

/** The person signed in as a member of staff (matched by e-mail), and the pick tasks in the order they should see them. */
export function useMyTasks() {
  const { pickTasks, employees, products } = useWms();
  const { user } = useAuth();
  const me = user ? employees.find((e) => e.email.toLowerCase() === user.email.toLowerCase()) : undefined;
  return { me, ranked: React.useMemo(() => rankTasksFor(me, pickTasks, products), [me, pickTasks, products]) };
}

/** Picking, one line at a time: go to the location, scan it, scan the item (each scan counts one unit, or the quantity in a GS1 label), confirm. */
export function PickFlow({ initialTask }: { initialTask?: string }) {
  const { pickTasks, inventory, actions } = useWms();
  const { can } = useAuth();
  const rules = useHandheldRules();
  const resolve = useResolver();
  const { flash, say, clear } = useFlash();
  const [asking, setAsking] = React.useState(false);
  const [taskId, setTaskId] = React.useState<string | null>(initialTask ?? null);
  // What was picked here, so the screen keeps going even when the connection is down and the server has not answered yet.
  const [done, setDone] = React.useState<Record<string, number>>({});
  const [skipped, setSkipped] = React.useState<Set<number>>(new Set());
  const [locOk, setLocOk] = React.useState(false);
  const [pending, setPending] = React.useState(0);

  const { me, ranked } = useMyTasks();
  const queue = ranked.map((r) => r.task);
  const whyOf = new Map(ranked.map((r) => [r.task.id, r.why] as const));
  const task = pickTasks.find((x) => x.id === taskId) ?? null;
  const picked = (i: number) => Math.max(task?.lines[i].picked ?? 0, done[`${taskId}|${i}`] ?? 0);
  const idx = task ? task.lines.findIndex((l, i) => picked(i) < l.quantity && !skipped.has(i)) : -1;
  const line = task && idx >= 0 ? task.lines[idx] : null;
  const allowed = can("pick.execute");

  const start = (id: string) => {
    // Taking an open task makes it yours, so nobody else is sent to it. Someone else's task is refused.
    const tk0 = pickTasks.find((x) => x.id === id);
    if (me && tk0 && !tk0.assigneeId) { const err = actions.claimTask(id, me); if (err) return say("bad", err); }
    else if (me && tk0?.assigneeId && tk0.assigneeId !== me.id) return say("bad", t("Someone else has this task."));
    setTaskId(id); setLocOk(false); setPending(0); setSkipped(new Set()); clear();
    const tk = pickTasks.find((x) => x.id === id);
    if (tk && tk.status !== "in_progress") actions.setTaskStatus(id, "in_progress");
  };
  const confirm = (qty: number, reason?: string) => {
    if (!task || !line) return;
    const total = picked(idx) + qty;
    actions.confirmPick(task.id, idx, total, reason);
    setAsking(false);
    setDone((d) => ({ ...d, [`${task.id}|${idx}`]: total }));
    setPending(0); setLocOk(false);
    const last = task.lines.every((l, i) => i === idx ? total >= l.quantity : picked(i) >= l.quantity);
    say(last ? "done" : total < line.quantity ? "warn" : "good", last ? t("Order {id} picked", { id: task.orderId }) : t("{sku}: {n} picked", { sku: line.sku, n: total }));
  };

  if (!allowed) return <p role="alert" className="rounded-lg bg-warning-soft p-3 text-warning-text">{t("Your role cannot pick.")}</p>;

  if (!task) {
    return (
      <div className="space-y-3">
        <ScanBox prompt={t("Scan an order or task number")} onScan={(code) => {
          const c = code.trim().toUpperCase();
          const hit = pickTasks.find((x) => x.status !== "completed" && (x.id.toUpperCase() === c || x.orderId.toUpperCase() === c));
          if (hit) { start(hit.id); say("good", hit.id); } else say("bad", t("No open pick task for “{code}”.", { code }));
        }} />
        <FlashLine flash={flash} />
        <h2 className="text-sm font-semibold text-muted-foreground">{t("Pick tasks")} ({queue.length})</h2>
        {queue.length === 0 && <p className="text-muted-foreground">{t("No pick tasks are waiting.")}</p>}
        {queue.map((x, i) => (
          <button key={x.id} type="button" onClick={() => start(x.id)} className="w-full rounded-xl border-2 p-3 text-left active:bg-accent">
            <span className="flex items-center justify-between"><span className="font-mono text-xl font-bold">{x.orderId}</span><span className={`text-xs font-bold uppercase ${x.priority === "urgent" ? "text-danger-text" : "text-muted-foreground"}`}>{i === 0 ? t("Next") + " · " : ""}{whyOf.get(x.id) === "mine" ? t("Yours") + " · " : whyOf.get(x.id) === "zone" ? t("Your zone") + " · " : ""}{x.priority}</span></span>
            <span className="text-sm text-muted-foreground">{x.customerName} · {t("Zone {zone}", { zone: x.zone })} · {x.lines.length} {t("lines")}</span>
          </button>
        ))}
      </div>
    );
  }

  if (!line) {
    const finished = task.lines.every((_, i) => picked(i) >= task.lines[i].quantity);
    return (
      <div className="space-y-3">
        <Instruction title={task.customerName} big={task.orderId} sub={finished ? t("All lines picked") : t("Some lines were skipped")} />
        <FlashLine flash={flash} />
        {!finished && <BigButton tone="secondary" onClick={() => setSkipped(new Set())}>{t("Go back to skipped lines")}</BigButton>}
        <BigButton onClick={() => { setTaskId(null); clear(); }}>{t("Next task")}</BigButton>
      </div>
    );
  }

  const remaining = line.quantity - picked(idx);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{task.orderId} · {t("line {n} of {total}", { n: idx + 1, total: task.lines.length })}</p>
      {rules.confirmLocation && !locOk ? (
        <>
          <Instruction title={t("Go to")} big={line.locationCode} sub={`${line.sku} · ${remaining} ${t("to pick")}`} />
          <ScanBox prompt={t("Scan the location")} onScan={(code) => {
            const r = resolve(code);
            if (locMatches(line.locationCode, code) || (r.kind === "location" && r.location.code === line.locationCode)) { setLocOk(true); say("good", t("Location confirmed")); }
            else say("bad", t("Wrong location. Go to {code}.", { code: line.locationCode }));
          }} />
        </>
      ) : (
        <>
          <Instruction title={t("Pick")} big={`${pending} / ${remaining}`} sub={`${line.sku} · ${line.productName}`} />
          <ScanBox prompt={t("Scan the item")} onScan={(code) => {
            const r = resolve(code);
            if (r.kind !== "product" || r.product.sku !== line.sku) return say("bad", t("Wrong item. Pick {sku}.", { sku: line.sku }));
            if (r.badCheckDigit) say("warn", t("Check digit of this barcode is wrong. Check the label."));
            // First expired, first out: a label showing a later expiry than other usable stock means the wrong lot is in hand.
            const older = rules.fefo === "off" ? null : olderStock(r.expiry, r.product.id, inventory);
            if (older && rules.fefo === "block") return say("bad", t("Older stock expires {date} at {code}. Take that first.", { date: formatDate(older.expiresAt!), code: older.locationCode }));
            if (older) say("warn", t("Older stock expires {date} at {code}.", { date: formatDate(older.expiresAt!), code: older.locationCode }));
            const add = r.quantity ?? 1;
            if (pending + add > remaining) return say("bad", t("That is more than the {n} needed.", { n: remaining }));
            const n = pending + add; setPending(n);
            if (n === remaining) confirm(n); else say("good", `${n} / ${remaining}`);
          }} />
          <Qty value={pending} onChange={setPending} min={0} max={remaining} label={t("Quantity picked")} />
          {asking ? (
            <div className="space-y-2 rounded-xl border-2 p-3" data-testid="short-reasons">
              <p className="font-bold">{t("Why is it short?")}</p>
              {([["not_found", t("Item not found")], ["damaged", t("Item damaged")], ["location_empty", t("Location empty")], ["other", t("Other reason")]] as const).map(([k, label]) => (
                <BigButton key={k} tone="secondary" onClick={() => confirm(pending, k)}>{label}</BigButton>
              ))}
            </div>
          ) : (
            <BigButton disabled={pending < 1} onClick={() => (pending < remaining && rules.shortPickReason ? setAsking(true) : confirm(pending))}>{pending < remaining ? t("Short pick: confirm {n}", { n: pending }) : t("Confirm pick")}</BigButton>
          )}
        </>
      )}
      <FlashLine flash={flash} />
      <div className="grid grid-cols-2 gap-2">
        <BigButton tone="secondary" onClick={() => { setSkipped((s) => new Set(s).add(idx)); setLocOk(false); setPending(0); say("warn", t("Skipped {sku}", { sku: line.sku })); }}>{t("Skip line")}</BigButton>
        <BigButton tone="secondary" onClick={() => { setTaskId(null); clear(); }}>{t("Leave task")}</BigButton>
      </div>
    </div>
  );
}

/** Blind cycle counting: the system quantity is never shown. */
export function CountFlow() {
  const { cycleCounts, actions } = useWms();
  const { can } = useAuth();
  const resolve = useResolver();
  const { flash, say, clear } = useFlash();
  const [countId, setCountId] = React.useState<string | null>(null);
  const [local, setLocal] = React.useState<Record<string, number>>({});
  const [step, setStep] = React.useState<"loc" | "item" | "qty">("loc");
  const [qty, setQty] = React.useState(0);

  const open = cycleCounts.filter((c) => c.status === "scheduled" || c.status === "in_progress");
  const count: CycleCount | null = cycleCounts.find((c) => c.id === countId) ?? null;
  const counted = (inv: string, fromStore?: number) => local[`${countId}|${inv}`] ?? fromStore;
  const line = count?.lines.find((l) => counted(l.inventoryId, l.counted) === undefined) ?? null;

  if (!can("inventory.adjust")) return <p role="alert" className="rounded-lg bg-warning-soft p-3 text-warning-text">{t("Your role cannot count stock.")}</p>;

  if (!count) {
    return (
      <div className="space-y-3">
        <h2 className="text-sm font-semibold text-muted-foreground">{t("Counts to do")} ({open.length})</h2>
        {open.length === 0 && <p className="text-muted-foreground">{t("No counts are scheduled.")}</p>}
        {open.map((c) => (
          <button key={c.id} type="button" className="w-full rounded-xl border-2 p-3 text-left active:bg-accent" onClick={() => { if (c.status === "scheduled") actions.startCycleCount(c.id); setCountId(c.id); setStep("loc"); clear(); }}>
            <span className="block font-mono text-xl font-bold">{c.id}</span>
            <span className="text-sm text-muted-foreground">{c.name} · {c.lines.length} {t("lines")}</span>
          </button>
        ))}
      </div>
    );
  }

  if (!line) {
    return (
      <div className="space-y-3">
        <Instruction title={count.name} big={count.id} sub={t("Every line is counted")} />
        <FlashLine flash={flash} />
        <BigButton onClick={() => { actions.submitCycleCount(count.id); say("done", t("Count {id} sent for review", { id: count.id })); setCountId(null); }}>{t("Send for review")}</BigButton>
        <BigButton tone="secondary" onClick={() => setCountId(null)}>{t("Back")}</BigButton>
      </div>
    );
  }

  const left = count.lines.filter((l) => counted(l.inventoryId, l.counted) === undefined).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{count.id} · {t("{n} lines left", { n: left })}</p>
      {step === "loc" && (
        <>
          <Instruction title={t("Go to")} big={line.locationCode} />
          <ScanBox prompt={t("Scan the location")} onScan={(code) => {
            if (locMatches(line.locationCode, code)) { setStep("item"); say("good", t("Location confirmed")); } else say("bad", t("Wrong location. Go to {code}.", { code: line.locationCode }));
          }} />
        </>
      )}
      {step === "item" && (
        <>
          <Instruction title={t("Count")} big={line.sku} sub={line.productName} />
          <ScanBox prompt={t("Scan the item")} onScan={(code) => {
            const r = resolve(code);
            if (r.kind !== "product" || r.product.sku !== line.sku) return say("bad", t("Wrong item. Count {sku}.", { sku: line.sku }));
            setQty(r.quantity ?? 0); setStep("qty"); say("good", line.sku);
          }} />
        </>
      )}
      {step === "qty" && (
        <section className="space-y-3 rounded-xl border-2 p-3">
          <p className="font-mono text-2xl font-extrabold">{line.sku}</p>
          <p className="text-muted-foreground">{t("How many are there?")}</p>
          <Qty value={qty} onChange={setQty} min={0} label={t("Counted quantity")} />
          <BigButton onClick={() => {
            actions.recordCount(count.id, line.inventoryId, qty);
            setLocal((m) => ({ ...m, [`${count.id}|${line.inventoryId}`]: qty }));
            setStep("loc"); say("good", t("{sku}: {n} counted", { sku: line.sku, n: qty }));
          }}>{t("Confirm count")}</BigButton>
        </section>
      )}
      <FlashLine flash={flash} />
      <BigButton tone="secondary" onClick={() => { setCountId(null); clear(); }}>{t("Leave count")}</BigButton>
    </div>
  );
}
