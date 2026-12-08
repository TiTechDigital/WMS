"use client";

import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/api-session";
import { t } from "@/lib/i18n";

type Status = Awaited<ReturnType<typeof api.mfaStatus>>;

/** Two-step sign-in with an authenticator app (TOTP). Shown to Admins when the server has the feature switched on. */
export function TwoStepCard() {
  const [st, setSt] = React.useState<Status | null>(null);
  const [setup, setSetup] = React.useState<{ secret: string; otpauthUri: string } | null>(null);
  const [codes, setCodes] = React.useState<string[] | null>(null);
  const [code, setCode] = React.useState("");
  const load = React.useCallback(() => { api.mfaStatus().then(setSt).catch(() => setSt(null)); }, []);
  React.useEffect(() => { load(); }, [load]);
  const fail = (e: unknown) => toast.error((e as Error).message);
  if (!st?.available || !st.eligible) return null;

  const start = async () => { try { setSetup(await api.mfaEnroll()); setCode(""); } catch (e) { fail(e); } };
  const confirm = async () => { try { const r = await api.mfaConfirm(code.trim()); setCodes(r.recoveryCodes); setSetup(null); setCode(""); load(); } catch (e) { fail(e); } };
  const remove = async () => { try { await api.mfaDisable(code.trim()); toast.success(t("Two-step sign-in removed")); setCode(""); load(); } catch (e) { fail(e); } };
  const newCodes = async () => { try { const r = await api.mfaRecoveryCodes(code.trim()); setCodes(r.recoveryCodes); setCode(""); load(); } catch (e) { fail(e); } };
  const verify = async () => { try { await api.mfaVerify(code.trim()); toast.success(t("Confirmed")); setCode(""); load(); } catch (e) { fail(e); } };

  return (
    <section aria-label={t("Two-step sign-in")} data-testid="two-step-card" className="max-w-xl space-y-3 rounded-lg border bg-surface p-4 shadow-card">
      <div>
        <h2 className="text-sm font-semibold">{t("Two-step sign-in")}</h2>
        <p className="text-xs text-muted-foreground">{t("Ask for a code from an authenticator app after the password. Recommended for every Admin.")}</p>
      </div>
      {codes && (
        <div role="status" className="space-y-1 rounded-md border border-warning p-3">
          <p className="text-xs font-medium">{t("Save these recovery codes now. Each works once and they are not shown again.")}</p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-xs">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <Button size="sm" variant="outline" onClick={() => setCodes(null)}>{t("I have saved them")}</Button>
        </div>
      )}
      {!st.enabled && !setup && <Button size="sm" onClick={start}>{t("Set up")}</Button>}
      {setup && (
        <div className="space-y-2">
          <p className="text-xs">{t("Add this key to your authenticator app, then enter the 6-digit code it shows.")}</p>
          <code className="block break-all rounded bg-subtle p-2 text-xs" data-testid="mfa-secret">{setup.secret}</code>
          <a href="/authenticatorapp" target="_blank" rel="noopener" className="inline-block text-xs text-primary underline-offset-2 hover:underline">{t("No authenticator? Use TiTech Authenticator")}</a>
          <div className="flex gap-2"><Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" aria-label={t("Code")} className="w-32" /><Button size="sm" onClick={confirm}>{t("Turn on")}</Button></div>
        </div>
      )}
      {st.enabled && (
        <div className="space-y-2">
          <p className="text-xs">{t("On. Recovery codes left: {n}", { n: st.recoveryCodesLeft })}</p>
          <p className="text-xs text-muted-foreground">{t("To get new recovery codes, type the 6-digit code from your app and press New recovery codes. The old ones stop working.")}</p>
          <div className="flex flex-wrap gap-2">
            <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" aria-label={t("Code")} className="w-40" />
            <Button size="sm" variant="outline" onClick={verify}>{t("Confirm code")}</Button>
            <Button size="sm" variant="outline" onClick={newCodes}>{t("New recovery codes")}</Button>
            <Button size="sm" variant="outline" onClick={remove}>{t("Remove")}</Button>
          </div>
        </div>
      )}
    </section>
  );
}
