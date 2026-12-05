"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api-session";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";

type Report = Awaited<ReturnType<typeof api.auditIntegrity>>;

/** Admin only: recomputes the audit trail's hash chain and says whether anything was changed or removed. */
export function AuditCheckCard() {
  const allowed = useAuth().can("settings.edit");
  const [busy, setBusy] = React.useState(false);
  const [r, setR] = React.useState<Report | null>(null);
  if (!allowed) return null;
  const run = async () => {
    setBusy(true);
    try { setR(await api.auditIntegrity()); } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <section aria-label={t("Audit trail check")} data-testid="audit-check-card" className="max-w-xl space-y-3 rounded-lg border bg-surface p-4 shadow-card">
      <div>
        <h3 className="text-sm font-semibold">{t("Audit trail check")}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{t("Recomputes the sealed history of everything done in your company and tells you if any entry was changed or removed.")}</p>
      </div>
      <Button size="sm" variant="secondary" onClick={run} disabled={busy}>{busy ? t("Checking…") : t("Run check")}</Button>
      {r && (
        <div role="status" className={`rounded-md border px-3 py-2 text-xs ${r.ok ? "border-success/30 bg-success-soft" : "border-danger/30 bg-danger-soft"}`}>
          <div className="font-semibold">{r.ok ? t("All good: nothing was changed or removed.") : t("Problem found")}</div>
          <div className="mt-1 text-muted-foreground">{r.seals} {t("seals")} · {r.rowsChecked} {t("entries checked")} · {r.unsealedRows} {t("newest entries not sealed yet")}</div>
          {r.problems.map((p, i) => <div key={i} className="mt-1">{p.kind}: {p.detail}</div>)}
        </div>
      )}
    </section>
  );
}
