"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { PlugZap } from "lucide-react";
import { LogoMark, PRODUCT_NAME } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

interface Info { clientName: string; redirectHost: string; user: { name: string; email: string; role: string }; company: string }

/** The approval step of the Claude connector sign-in: the person, signed in to Stokka, decides whether to hand their access to the connector. */
export function ConnectView() {
  const params = useSearchParams();
  const query = params.toString();
  const [info, setInfo] = React.useState<Info | null>(null);
  const [error, setError] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let live = true;
    (async () => {
      const r = await fetch(`/api/oauth/authorize/info?${query}`, { credentials: "same-origin" });
      if (r.status === 401) { window.location.replace(`/login?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`); return; }
      const body = await r.json().catch(() => ({}));
      if (!live) return;
      if (!r.ok) { setCode(String(body.error ?? "")); setError(body.message || t("This connector request is not valid.")); }
      else setInfo(body as Info);
    })().catch(() => live && setError(t("Could not reach the server.")));
    return () => { live = false; };
  }, [query]);

  /** Ends this browser's Stokka session (allowed even while a two-step code is pending) and starts the sign-in again, then comes back here. */
  async function signInAsSomeoneElse() {
    setBusy(true);
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" }).catch(() => null);
    window.location.replace(`/login?next=${encodeURIComponent(`/oauth/authorize?${query}`)}`);
  }

  async function decide(approve: boolean) {
    setBusy(true); setError("");
    const body = Object.fromEntries(params.entries()); // the same values the connector sent
    const r = await fetch("/api/oauth/authorize/decision", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, approve }) }).catch(() => null);
    const out = r ? await r.json().catch(() => ({})) : {};
    if (r?.ok && out.redirect) { window.location.assign(out.redirect); return; }
    setBusy(false);
    setError(out.message || t("Could not complete the request."));
  }

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col justify-center gap-6 p-6">
      <div className="flex items-center gap-2"><LogoMark /><span className="text-lg font-semibold">{PRODUCT_NAME}</span></div>
      <div className="rounded-lg border bg-card p-5 shadow-sm">
        <div className="mb-3 flex items-center gap-2 text-lg font-semibold"><PlugZap className="size-5" aria-hidden />{t("Connect to Stokka")}</div>
        {!info && !error && <p className="text-sm text-muted-foreground">{t("Loading…")}</p>}
        {info && (
          <div className="space-y-4 text-sm">
            <p>{t("{app} wants to work in Stokka as you.", { app: info.clientName })}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-muted-foreground">{t("Signed in as")}</dt><dd>{info.user.name} ({info.user.email})</dd>
              <dt className="text-muted-foreground">{t("Company")}</dt><dd>{info.company}</dd>
              <dt className="text-muted-foreground">{t("Your role")}</dt><dd>{info.user.role}</dd>
              <dt className="text-muted-foreground">{t("Returns to")}</dt><dd>{info.redirectHost}</dd>
            </dl>
            <p className="text-muted-foreground">{t("It can read and change what your role allows, and every change is recorded under your name. You can disconnect it at any time. Approve only if you started this connection.")}</p>
            <div className="flex gap-2">
              <Button onClick={() => decide(true)} disabled={busy}>{t("Allow")}</Button>
              <Button variant="outline" onClick={() => decide(false)} disabled={busy}>{t("Cancel")}</Button>
            </div>
            {busy && <p role="status" className="text-muted-foreground">{t("One moment, do not close this page.")}</p>}
            <button type="button" className="text-sm underline" onClick={signInAsSomeoneElse} disabled={busy}>{t("Not you? Sign in as someone else")}</button>
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
        {code === "mfa_required" && (
          <div className="mt-3 space-y-2 text-sm">
            <p>{t("This browser is signed in to Stokka, but the two-step code has not been entered. Sign in again to enter it, or sign in as someone else.")}</p>
            <Button onClick={signInAsSomeoneElse} disabled={busy}>{t("Sign in again")}</Button>
          </div>
        )}
      </div>
    </main>
  );
}
