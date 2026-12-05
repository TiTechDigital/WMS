"use client";

import * as React from "react";
import { toast } from "sonner";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusBadge } from "@/components/shared/status-badge";
import { DescriptionList } from "@/components/shared/description-list";
import { useConfirm } from "@/components/shared/confirm-dialog";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { RETURN_STATUS } from "@/lib/status";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { isReceiptComplete, refundValue } from "@/lib/domain/returns";
import type { ReturnDisposition } from "@/types";
import { t, tx } from "@/lib/i18n";

const DISPOSITIONS: { value: ReturnDisposition; label: string; hint: string }[] = [
  { value: "restock", label: "Restock", hint: "Back to sellable stock" },
  { value: "quarantine", label: "Quarantine", hint: "Hold for inspection, not sellable" },
  { value: "scrap", label: "Scrap", hint: "Write off" },
];

export function ReturnSheet({ id, onOpenChange }: { id: string | null; onOpenChange: (v: boolean) => void }) {
  const { returns, actions } = useWms();
  const { can } = useAuth();
  const { confirm, dialog } = useConfirm();
  const r = returns.find((x) => x.id === id);
  const [draft, setDraft] = React.useState<Record<string, { qty: string; disposition?: ReturnDisposition }>>({});
  const allowed = can("returns.process");

  React.useEffect(() => {
    if (r) setDraft(Object.fromEntries(r.lines.map((l) => [l.productId, { qty: String(l.quantity), disposition: undefined }])));
  }, [r?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const draftLines = r ? r.lines.map((l) => ({ ...l, receivedQty: Number(draft[l.productId]?.qty ?? 0), disposition: draft[l.productId]?.disposition })) : [];
  const ready = r?.status === "authorized" && isReceiptComplete(draftLines) && draftLines.every((l) => Number.isInteger(l.receivedQty));

  return (
    <Sheet open={!!r} onOpenChange={onOpenChange}>
      <SheetContent width="lg">
        {r && (
          <>
            <SheetHeader>
              <div className="flex flex-wrap items-center gap-2">
                <SheetTitle className="font-mono">{r.id}</SheetTitle>
                <StatusBadge map={RETURN_STATUS} value={r.status} />
              </div>
              <SheetDescription>
                {r.customerName} {t("· against")} {r.orderId}
              </SheetDescription>
            </SheetHeader>
            <SheetBody className="space-y-5">
              <DescriptionList
                items={[
                  ["Reason", r.reason],
                  ["Requested", formatDateTime(r.createdAt)],
                  ...(r.receivedAt ? ([["Received", formatDateTime(r.receivedAt)]] as [string, string][]) : []),
                  ...(r.notes ? ([["Notes", r.notes]] as [string, string][]) : []),
                ]}
              />
              <div className="overflow-x-auto rounded-md border">
                <table className="w-full text-[13px]">
                  <caption className="sr-only">{t("Return lines")}</caption>
                  <thead className="bg-subtle text-left text-2xs uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2">{t("Product")}</th>
                      <th scope="col" className="px-3 py-2 text-right">{t("Expected")}</th>
                      <th scope="col" className="px-3 py-2 text-right">{t("Received")}</th>
                      <th scope="col" className="px-3 py-2">{t("Disposition")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.lines.map((l) => (
                      <tr key={l.productId} className="border-t">
                        <td className="px-3 py-2">
                          <div className="max-w-[200px] truncate">{l.productName}</div>
                          <div className="font-mono text-2xs text-muted-foreground">{l.sku}</div>
                        </td>
                        <td className="px-3 py-2 text-right tabular">{l.quantity}</td>
                        <td className="px-3 py-2 text-right tabular">
                          {r.status === "authorized" && allowed ? (
                            <Input aria-label={t("Received quantity for {sku}", { sku: l.sku })} inputMode="numeric" className="ml-auto h-8 w-20 text-right tabular" value={draft[l.productId]?.qty ?? ""} onChange={(e) => setDraft((d) => ({ ...d, [l.productId]: { ...d[l.productId], qty: e.target.value } }))} />
                          ) : r.status === "closed" ? (
                            l.receivedQty
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {r.status === "authorized" && allowed ? (
                            <Select value={draft[l.productId]?.disposition ?? ""} onValueChange={(v) => setDraft((d) => ({ ...d, [l.productId]: { ...d[l.productId], disposition: v as ReturnDisposition } }))}>
                              <SelectTrigger aria-label={t("Disposition for {sku}", { sku: l.sku })} className="h-8 w-36">
                                <SelectValue placeholder={t("Choose…")} />
                              </SelectTrigger>
                              <SelectContent>
                                {DISPOSITIONS.map((d) => (
                                  <SelectItem key={d.value} value={d.value}>
                                    {tx(d.label)} · {tx(d.hint)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <span className="capitalize">{l.disposition ?? "—"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-[13px] text-muted-foreground">
                {r.status === "closed" ? t("Refund issued: ") : t("Refund on receipt: ")}
                <span className="font-medium text-foreground">{formatCurrency(refundValue(r.status === "closed" ? r.lines : draftLines))}</span>
              </p>
            </SheetBody>
            <SheetFooter>
              {r.status === "requested" && (
                <>
                  <Button variant="ghost" disabled={!allowed} onClick={() => confirm({ title: t("Reject {id}?", { id: r.id }), description: t("The customer is told the return was declined. No stock or refund changes."), confirmLabel: t("Reject return"), tone: "danger", onConfirm: () => { actions.reviewReturn(r.id, "rejected"); toast.warning(t("{id} rejected", { id: r.id })); } })}>
                    {t("Reject")}
                  </Button>
                  <Button disabled={!allowed} onClick={() => { actions.reviewReturn(r.id, "authorized"); toast.success(t("{id} authorized", { id: r.id }), { description: t("The customer can ship the items back.") }); }}>
                    {t("Authorize return")}
                  </Button>
                </>
              )}
              {r.status === "authorized" && (
                <Button
                  disabled={!allowed || !ready}
                  onClick={() => {
                    const res = actions.receiveReturn(r.id, draftLines.map((l) => ({ productId: l.productId, receivedQty: l.receivedQty, disposition: l.disposition! })));
                    if (res) toast.success(t("{id} received", { id: r.id }), { description: t("{restocked} units restocked · refund {v1}", { restocked: res.restocked, v1: formatCurrency(res.refund) }) });
                  }}
                >
                  {t("Receive and close")}
                </Button>
              )}
            </SheetFooter>
            {dialog}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
