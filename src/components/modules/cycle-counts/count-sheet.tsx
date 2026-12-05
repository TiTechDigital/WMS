"use client";

import * as React from "react";
import { toast } from "sonner";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/shared/status-badge";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { COUNT_STATUS } from "@/lib/status";
import { formatCurrency, formatNumber } from "@/lib/format";
import { countSummary, isCountComplete, lineValueImpact, lineVariance } from "@/lib/domain/cycle-count";
import { cn } from "@/lib/utils";
import { t } from "@/lib/i18n";

export function CountSheet({ id, onOpenChange }: { id: string | null; onOpenChange: (v: boolean) => void }) {
  const { cycleCounts, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const c = cycleCounts.find((x) => x.id === id);
  const s = c ? countSummary(c) : null;
  const counting = c?.status === "in_progress";
  const showExpected = c ? c.status === "review" || c.status === "completed" : false;
  const canCount = can("inventory.adjust");

  return (
    <Sheet open={!!c} onOpenChange={onOpenChange}>
      <SheetContent width="xl">
        {c && s && (
          <>
            <SheetHeader>
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="font-mono">{c.id}</SheetTitle>
                <StatusBadge map={COUNT_STATUS} value={c.status} />
              </div>
              <SheetDescription>
                {c.name} · {s.counted}/{s.lines} {t("counted")}{c.assignedTo ? ` · ${c.assignedTo}` : ""}
              </SheetDescription>
            </SheetHeader>
            <SheetBody className="space-y-4">
              {c.status === "scheduled" && <p className="text-[13px] text-muted-foreground">{t("This count has not started. Start it to begin entering quantities.")}</p>}
              {counting && <p className="text-[13px] text-muted-foreground">{t("Blind count: system quantities are hidden. Count what is physically in each location and enter it.")}</p>}
              {(c.status === "review" || c.status === "completed") && (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["Variances", s.variances],
                    ["Net units", `${s.netUnits > 0 ? "+" : ""}${s.netUnits}`],
                    ["Net value", formatCurrency(s.netValue)],
                    ["Accuracy", `${(s.accuracy * 100).toFixed(1)}%`],
                  ].map(([k, v]) => (
                    <div key={k} className="rounded-md border bg-subtle px-3 py-2">
                      <div className="text-2xs text-muted-foreground">{k}</div>
                      <div className="text-base font-semibold tabular">{v}</div>
                    </div>
                  ))}
                </div>
              )}
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-[13px]">
                  <caption className="sr-only">{t("Lines to count")}</caption>
                  <thead className="bg-subtle text-left text-2xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2">{t("Location")}</th>
                      <th scope="col" className="px-3 py-2">{t("Product")}</th>
                      {showExpected && <th scope="col" className="px-3 py-2 text-right">{t("System")}</th>}
                      <th scope="col" className="px-3 py-2 text-right">{t("Counted")}</th>
                      {showExpected && <th scope="col" className="px-3 py-2 text-right">{t("Variance")}</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {c.lines.map((l) => {
                      const v = lineVariance(l);
                      return (
                        <tr key={l.inventoryId} className={cn("border-t", showExpected && v !== 0 && "bg-warning-soft/40")}>
                          <td className="px-3 py-2 font-mono text-xs">{l.locationCode}</td>
                          <td className="px-3 py-2">
                            <div className="max-w-[220px] truncate">{l.productName}</div>
                            <div className="font-mono text-2xs text-muted-foreground">{l.sku}</div>
                          </td>
                          {showExpected && <td className="px-3 py-2 text-right tabular">{formatNumber(l.expected)}</td>}
                          <td className="px-3 py-2 text-right tabular">
                            {counting && canCount ? (
                              <Input
                                aria-label={t("Counted quantity for {sku} at {locationCode}", { sku: l.sku, locationCode: l.locationCode })}
                                inputMode="numeric"
                                className="ml-auto h-8 w-24 text-right tabular"
                                value={l.counted ?? ""}
                                onChange={(e) => {
                                  const raw = e.target.value.trim();
                                  if (raw === "") return actions.recordCount(c.id, l.inventoryId, undefined);
                                  const n = Number(raw);
                                  if (Number.isInteger(n) && n >= 0) actions.recordCount(c.id, l.inventoryId, n);
                                }}
                              />
                            ) : l.counted === undefined ? (
                              <span className="text-muted-foreground">—</span>
                            ) : (
                              formatNumber(l.counted)
                            )}
                          </td>
                          {showExpected && (
                            <td className={cn("px-3 py-2 text-right font-medium tabular", v < 0 && "text-danger-text", v > 0 && "text-success-text")}>
                              {l.counted === undefined ? "—" : v === 0 ? "0" : `${v > 0 ? "+" : ""}${v} (${formatCurrency(lineValueImpact(l))})`}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </SheetBody>
            <SheetFooter>
              {c.status === "scheduled" && (
                <>
                  <Button variant="ghost" disabled={!can("count.manage")} onClick={() => confirm({ title: t("Cancel {id}?", { id: c.id }), description: t("No stock changes. The count is closed."), confirmLabel: t("Cancel count"), tone: "danger", onConfirm: () => actions.cancelCycleCount(c.id) })}>
                    {t("Cancel count")}
                  </Button>
                  <Button disabled={!canCount} onClick={() => actions.startCycleCount(c.id)}>
                    {t("Start count")}
                  </Button>
                </>
              )}
              {counting && (
                <>
                  <Button variant="ghost" disabled={!can("count.manage")} onClick={() => confirm({ title: t("Cancel {id}?", { id: c.id }), description: t("Counted quantities are discarded. No stock changes."), confirmLabel: t("Cancel count"), tone: "danger", onConfirm: () => actions.cancelCycleCount(c.id) })}>
                    {t("Cancel count")}
                  </Button>
                  <Button
                    disabled={!canCount || !isCountComplete(c)}
                    onClick={() => {
                      const status = actions.submitCycleCount(c.id);
                      if (status === "review") toast.warning(t("{id} needs review", { id: c.id }), { description: t("Variances found. A manager must approve before stock changes.") });
                      else if (status === "completed") toast.success(t("{id} complete", { id: c.id }), { description: t("No variances. Stock is accurate.") });
                    }}
                  >
                    {t("Submit count (")}{s.counted}/{s.lines})
                  </Button>
                </>
              )}
              {c.status === "review" && (
                <>
                  <Button variant="secondary" disabled={!can("count.approve")} onClick={() => { actions.requestRecount(c.id); toast.info(t("Variance lines sent back for recount")); }}>
                    {t("Request recount")}
                  </Button>
                  <Button
                    disabled={!can("count.approve")}
                    title={can("count.approve") ? undefined : t("Needs the Manager role or higher")}
                    onClick={() =>
                      confirm({
                        title: t("Approve {id}?", { id: c.id }),
                        description: t("{variances} adjustment{v1} will be posted. Net {v2}{netUnits} units ({v4}). Inventory is corrected immediately.", { variances: s.variances, v1: s.variances === 1 ? "" : "s", v2: s.netUnits > 0 ? "+" : "", netUnits: s.netUnits, v4: formatCurrency(s.netValue) }),
                        confirmLabel: t("Approve and post"),
                        onConfirm: () => {
                          const n = actions.approveCycleCount(c.id);
                          toast.success(t("{n} adjustment{v1} posted", { n: n, v1: n === 1 ? "" : "s" }));
                        },
                      })
                    }
                  >
                    {t("Approve and post")}
                  </Button>
                </>
              )}
            </SheetFooter>
            {dialog}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
