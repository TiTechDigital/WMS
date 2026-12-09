"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CarrierLogo } from "@/components/shared/carrier-logo";
import { api } from "@/lib/api-session";
import type { CarrierRequest } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";

/** For Stokka staff only (people named in PLATFORM_REVIEWER_EMAILS): custom carrier connections from every company waiting for approval. */
export function CarrierReviewCard() {
  const [reviewer, setReviewer] = useState(false);
  const [status, setStatus] = useState<"pending" | "approved" | "rejected">("pending");
  const [rows, setRows] = useState<CarrierRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const fail = (e: unknown) => toast.error((e as Error).message);
  useEffect(() => { void api.platformMe().then((r) => setReviewer(r.reviewer)).catch(() => undefined); }, []);
  const load = useCallback(async () => { setRows((await api.platformCarrierRequests(status)).requests); }, [status]);
  useEffect(() => {
    if (!reviewer) return;
    void load().catch(fail);
    const again = () => void load().catch(fail);
    window.addEventListener("wms:carriers-changed", again);
    return () => window.removeEventListener("wms:carriers-changed", again);
  }, [reviewer, load]);
  if (!reviewer) return null;

  async function decide(r: CarrierRequest, decision: "approve" | "reject") {
    const note = decision === "reject" ? window.prompt(t("Why is it rejected? The customer will read this."))?.trim() : undefined;
    if (decision === "reject" && !note) return;
    setBusy(true);
    try { await api.reviewCarrierRequest(r.id, decision, note); toast.success(decision === "approve" ? t("Approved. It is connected now.") : t("Rejected")); await load(); } catch (e) { fail(e); } finally { setBusy(false); }
  }
  return (
    <Card>
      <CardHeader title={t("Carrier reviews")} description={t("Custom carrier connections from every company. Approving switches the connection on at once.")}
        actions={<span className="flex gap-1">{(["pending", "approved", "rejected"] as const).map((s) => <Button key={s} size="sm" variant={status === s ? "default" : "ghost"} onClick={() => setStatus(s)}>{t(s === "pending" ? "Pending" : s === "approved" ? "Approved" : "Rejected")}</Button>)}</span>} />
      <CardContent className="space-y-3">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("Nothing here.")}</p>}
        {rows.map((r) => {
          const services = (Array.isArray(r.config.services) ? r.config.services : []) as { code: string; name: string; transitDays: number; baseFee: number; perKg: number; maxWeightKg?: number; countries?: string[] }[];
          return (
            <div key={r.id} className="space-y-2 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2"><CarrierLogo id={r.catalogId} name={r.name} /><strong>{r.name}</strong><Badge tone="neutral">{r.company}</Badge>{r.status !== "pending" && <Badge tone={r.status === "approved" ? "success" : "danger"}>{r.status}</Badge>}</span>
                <span className="text-xs text-muted-foreground">{r.submittedAt ? formatDateTime(r.submittedAt) : ""}</span>
              </div>
              <div className="grid gap-1 text-xs md:grid-cols-2">
                <span>{t("Sender")}: {r.config.sender ? `${r.config.sender.name}, ${r.config.sender.street1}, ${r.config.sender.postalCode} ${r.config.sender.city}, ${r.config.sender.country}` : "-"}</span>
                <span>{t("Tracking link")}: {String(r.config.trackingUrlTemplate ?? "-")}</span>
              </div>
              <table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th>{t("Code")}</th><th>{t("Service name")}</th><th>{t("Days")}</th><th>{t("Base fee")}</th><th>{t("Per kg")}</th><th>{t("Max kg")}</th><th>{t("Countries")}</th></tr></thead>
                <tbody>{services.map((x) => <tr key={x.code}><td>{x.code}</td><td>{x.name}</td><td>{x.transitDays}</td><td>{x.baseFee}</td><td>{x.perKg}</td><td>{x.maxWeightKg ?? "-"}</td><td>{x.countries?.join(", ") ?? "-"}</td></tr>)}</tbody></table>
              {r.note && <p className="text-xs text-muted-foreground">{t("Reviewer's note:")} {r.note}{r.reviewedBy ? ` (${r.reviewedBy})` : ""}</p>}
              {r.status === "pending" && <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => decide(r, "approve")}>{t("Approve")}</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => decide(r, "reject")}>{t("Reject")}</Button></div>}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
