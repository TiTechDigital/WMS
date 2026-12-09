"use client";

import * as React from "react";
import { Check, Package, PackageCheck, Truck, TriangleAlert, Undo2 } from "lucide-react";
import { api } from "@/lib/api-session";
import { ApiError, type PublicTracking } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { t } from "@/lib/i18n";

const STEPS = ["created", "in_transit", "out_for_delivery", "delivered"] as const;
const LABEL: Record<string, string> = {
  created: "Label created", in_transit: "On its way", out_for_delivery: "Out for delivery", delivered: "Delivered", exception: "Problem with delivery", returned: "Returning to sender", voided: "Cancelled",
};
const day = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "full" }).format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso));
const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** The page the end customer opens from the link in their email or message. No account, no menu: where the parcel is, and nothing else. */
export function PublicTrackingPage({ token }: { token: string }) {
  const [d, setD] = React.useState<PublicTracking | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [email, setEmail] = React.useState("");
  const [sub, setSub] = React.useState<"idle" | "busy" | "done">("idle");
  const [bye, setBye] = React.useState(false);
  const msg = (e: unknown) => (e as ApiError).message ?? t("Something went wrong.");

  const load = React.useCallback(async () => {
    try { setD(await api.publicTrack(token)); setError(null); } catch (e) { setError(msg(e)); }
  }, [token]);
  React.useEffect(() => {
    void load();
    // The unsubscribe link of an email lands here with ?u=<id>.<secret>.
    const u = new URLSearchParams(window.location.search).get("u");
    if (u) api.publicTrackUnsubscribe(token, u).then(() => setBye(true)).catch(() => setBye(false));
  }, [load, token]);
  // A parcel on the move is worth looking at again; the server asks the carrier at most every few minutes however many people look.
  React.useEffect(() => {
    if (!d?.canFollow) return;
    const i = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 5 * 60_000);
    return () => clearInterval(i);
  }, [d?.canFollow, load]);

  if (!d) return <main className="mx-auto max-w-xl p-6"><p role={error ? "alert" : "status"} className="text-sm" data-testid="track-state">{error ?? t("Loading…")}</p></main>;

  const bad = d.status === "exception" || d.status === "returned" || d.voided;
  const at = Math.max(0, STEPS.indexOf(d.status as (typeof STEPS)[number]));
  const dest = d.destination ? [d.destination.city, d.destination.country].filter(Boolean).join(", ") : "";
  async function follow(e: React.FormEvent) {
    e.preventDefault(); setSub("busy"); setError(null);
    try { await api.publicTrackSubscribe(token, email); setSub("done"); } catch (e2) { setError(msg(e2)); setSub("idle"); }
  }

  return (
    <main className="mx-auto max-w-2xl space-y-5 p-4 sm:p-8" data-testid="track-page">
      <header>
        <p className="text-sm text-muted-foreground">{d.company}</p>
        <h1 className="text-xl font-semibold">{t("Track your parcel")}</h1>
        <p className="text-xs text-muted-foreground">{t("Order {n}", { n: d.order })} · {d.carrier}{d.service ? ` ${d.service}` : ""}{dest ? ` · ${t("to {place}", { place: dest })}` : ""}</p>
      </header>
      {bye && <p role="status" className="rounded-md border bg-subtle px-3 py-2 text-sm">{t("You will not get these emails any more.")}</p>}
      {error && <p role="alert" className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger-text">{error}</p>}

      <section className="rounded-lg border bg-surface p-4 shadow-card" aria-label={t("Status")}>
        <div className="flex items-center gap-3">
          <span className={`grid h-10 w-10 place-items-center rounded-full ${bad ? "bg-danger-soft text-danger-text" : d.status === "delivered" ? "bg-success-soft text-success-text" : "bg-primary/10 text-primary"}`}>
            {d.voided ? <Package className="h-5 w-5" /> : d.status === "returned" ? <Undo2 className="h-5 w-5" /> : d.status === "exception" ? <TriangleAlert className="h-5 w-5" /> : d.status === "delivered" ? <PackageCheck className="h-5 w-5" /> : <Truck className="h-5 w-5" />}
          </span>
          <div>
            <p className="text-lg font-semibold" data-testid="track-status">{t(LABEL[d.status] ?? "On its way")}</p>
            {d.deliveredAt ? <p className="text-sm text-muted-foreground">{when(d.deliveredAt)}</p>
              : d.estimatedDelivery && !bad ? <p className="text-sm text-muted-foreground">{t("Expected around {date}", { date: day(d.estimatedDelivery) })}</p> : null}
          </div>
        </div>
        {d.voided ? <p className="mt-3 text-sm text-muted-foreground">{t("This shipment was cancelled. If you were expecting a parcel, ask {company} for a new link.", { company: d.company })}</p> : (
          <ol className="mt-4 grid grid-cols-4 gap-1" aria-label={t("Progress")}>
            {STEPS.map((s, i) => (
              <li key={s} className="text-center text-2xs" aria-current={i === at ? "step" : undefined}>
                <span className={`mx-auto mb-1 grid h-6 w-6 place-items-center rounded-full border ${i <= at && !bad ? "border-primary bg-primary text-primary-foreground" : "bg-surface text-muted-foreground"}`}>{i < at || d.status === "delivered" ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>
                <span className={i <= at ? "font-medium" : "text-muted-foreground"}>{t(LABEL[s])}</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {d.parcels.length > 0 && (
        <section className="rounded-lg border bg-surface p-4 shadow-card" aria-label={t("Parcels")}>
          <h2 className="mb-2 text-sm font-semibold">{d.parcels.length > 1 ? t("{n} parcels", { n: d.parcels.length }) : t("Parcel")}</h2>
          <ul className="space-y-1 text-sm">
            {d.parcels.map((p) => (
              <li key={p.tracking} className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted-foreground">{d.parcels.length > 1 ? `${p.seq}.` : t("Tracking number")}</span>
                <span className="font-mono">{p.tracking}</span>
                {p.url && <a className="text-xs underline" href={p.url} target="_blank" rel="noopener noreferrer">{t("Open on the carrier's site")}</a>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-lg border bg-surface p-4 shadow-card" aria-label={t("History")}>
        <h2 className="mb-2 text-sm font-semibold">{t("History")}</h2>
        {d.events.length === 0 ? <p className="text-sm text-muted-foreground">{t("No scan from the carrier yet. It usually appears within a day of pick-up.")}</p> : (
          <ol className="space-y-3 border-l pl-4" data-testid="track-events">
            {d.events.map((e, i) => (
              <li key={`${e.tracking}-${e.occurredAt}-${i}`} className="relative text-sm">
                <span className={`absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full ${i === 0 ? "bg-primary" : "bg-muted-foreground/40"}`} />
                <p className="font-medium">{e.description}</p>
                <p className="text-xs text-muted-foreground">{when(e.occurredAt)}{e.location ? ` · ${e.location}` : ""}</p>
              </li>
            ))}
          </ol>
        )}
        {d.checkedAt && <p className="mt-3 text-2xs text-muted-foreground">{t("Last checked {time}", { time: when(d.checkedAt) })}</p>}
      </section>

      {d.canFollow && (
        <form onSubmit={follow} className="space-y-2 rounded-lg border bg-surface p-4 shadow-card" aria-label={t("Get updates by email")}>
          <h2 className="text-sm font-semibold">{t("Get updates by email")}</h2>
          {sub === "done" ? <p role="status" className="text-sm text-success-text" data-testid="track-subscribed">{t("Done. We will write to you when the parcel moves.")}</p> : (
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs">{t("Email")}<Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mt-1 w-64" /></label>
              <Button type="submit" size="sm" disabled={sub === "busy" || !email}>{t("Notify me")}</Button>
            </div>
          )}
          <p className="text-2xs text-muted-foreground">{t("Used only to tell you about this parcel. Every email has a link to stop them.")}</p>
        </form>
      )}
      <footer className="pb-4 text-center text-2xs text-muted-foreground">{t("Anyone with this link can see where the parcel is. Do not share it if you would rather not.")}</footer>
    </main>
  );
}
