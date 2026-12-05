"use client";

import * as React from "react";
import { ArrowRight, CheckCircle2, ShieldCheck, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AiActionRow } from "@/lib/api-client";
import { t } from "@/lib/i18n";

/** A change the assistant has prepared. It is only a proposal until the person presses Confirm. */
export function ActionCard({ action, busy, isAdmin, approveLabel, cancelLabel, onConfirm, onCancel }: { action: AiActionRow; busy: boolean; isAdmin: boolean; approveLabel?: string; cancelLabel?: string; onConfirm: () => void; onCancel: () => void }) {
  const p = action.preview;
  return (
    <div className="rounded-lg border-2 border-primary/30 bg-surface p-3 text-[13px]" data-testid="ai-action" data-status={action.status}>
      <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wide text-primary"><ShieldCheck className="size-3.5" aria-hidden /> {t("Proposed change")}{action.status === "proposed" ? (approveLabel ? t(" — needs your approval") : isAdmin ? t(" — needs your confirmation") : t(" — needs approval")) : ""}</p>
      <p className="mt-1 font-medium">{action.summary}</p>
      {p.lines && p.lines.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {p.lines.map((l) => (
            <li key={l.sku} className="rounded bg-subtle px-2 py-1.5 text-xs">
              <span className="font-mono font-medium">{l.quantity} × {l.sku}</span>{l.name ? <span className="text-muted-foreground"> · {l.name}</span> : null}
              {l.source && l.destination && (
                <span className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-muted-foreground">
                  <span>{l.source.location}: {l.source.before} <ArrowRight className="inline size-3" aria-hidden /> {l.source.after}</span>
                  <span aria-hidden>·</span>
                  <span>{l.destination.location}: {l.destination.before} <ArrowRight className="inline size-3" aria-hidden /> {l.destination.after}</span>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {p.effect && <p className="mt-2 text-xs text-muted-foreground">{p.effect}</p>}
      {action.status === "proposed" && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" onClick={onConfirm} disabled={busy}>{busy ? t("Working…") : approveLabel ?? (isAdmin ? t("Confirm") : t("Send for approval"))}</Button>
          <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>{cancelLabel ?? t("Cancel")}</Button>
        </div>
      )}
      {action.status === "proposed" && !isAdmin && <p className="mt-1.5 text-2xs text-muted-foreground">{t("Nothing changes until an Admin approves it.")}</p>}
      {action.status === "pending_approval" && (
        <div className="mt-3 flex items-center gap-2">
          <p className="flex-1 text-xs font-medium text-warning-text" data-testid="ai-waiting">{t("Waiting for an Admin to approve. Nothing has been changed.")}</p>
          <Button size="sm" variant="outline" onClick={onCancel} disabled={busy}>{t("Withdraw")}</Button>
        </div>
      )}
      {action.status === "rejected" && <p className="mt-2 flex items-center gap-1.5 text-xs text-destructive"><XCircle className="size-3.5" aria-hidden /> {t("An Admin declined this")}{action.note ? `: ${action.note}` : "."} {t("Nothing was changed.")}</p>}
      {action.status === "executed" && <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-success-text"><CheckCircle2 className="size-3.5" aria-hidden /> {t("Done")}{action.result?.number ? ` — ${action.result.number}` : ""}{t(". Recorded in the audit log.")}</p>}
      {action.status === "cancelled" && <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><XCircle className="size-3.5" aria-hidden /> {t("Cancelled. Nothing was changed.")}</p>}
      {action.status === "failed" && <p className="mt-2 flex items-center gap-1.5 text-xs text-destructive"><XCircle className="size-3.5" aria-hidden /> {t("Not done")}{action.error ? `: ${action.error}` : "."} {t("Nothing was changed.")}</p>}
    </div>
  );
}
