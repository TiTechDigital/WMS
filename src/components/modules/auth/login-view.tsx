"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/store/auth";
import { LogoMark, PRODUCT_NAME } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { API_MODE } from "@/lib/api-mode";
import { ROLES, type AppRole } from "@/lib/domain/permissions";
import { t } from "@/lib/i18n";
import { LanguageSwitcher } from "@/components/layout/language-switcher";

const DESCRIPTION: Record<AppRole, string> = {
  Viewer: "Read-only access to every screen.",
  Operator: "Receive, pick, pack, transfer, count and process returns.",
  Supervisor: "Operator, plus release orders, manage counts and edit the catalog.",
  Manager: "Supervisor, plus approve adjustments and count variances.",
  Admin: "Manager, plus system settings.",
};

const safeNext = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/dashboard");

export function LoginView() {
  const { signIn, signInWithPassword, status } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<AppRole>("Manager");
  const [errors, setErrors] = React.useState<{ name?: string; email?: string }>({});

  React.useEffect(() => {
    if (status === "authed") router.replace(next);
  }, [status, next, router]);

  const [tenant, setTenant] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [formError, setFormError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [needCode, setNeedCode] = React.useState(false);
  const [code, setCode] = React.useState("");

  const submitServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError("");
    setBusy(true);
    try {
      const who = await signInWithPassword(tenant.trim().toLowerCase(), email.trim(), password, needCode ? code.trim() : undefined);
      router.replace(who.portalCustomer ? "/portal" : next);
    } catch (err) {
      if ((err as { code?: string }).code === "mfa_code_needed") { setNeedCode(true); setFormError(""); }
      else setFormError((err as Error).message || t("Could not sign in."));
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: typeof errors = {};
    if (!name.trim()) errs.name = t("Enter your name.");
    if (!/^\S+@\S+\.\S+$/.test(email)) errs.email = t("Enter a valid email address.");
    setErrors(errs);
    if (Object.keys(errs).length) return;
    signIn({ name: name.trim(), email: email.trim(), role });
    router.replace(next);
  };

  return (
    <main id="main" className="relative flex min-h-screen items-center justify-center bg-subtle px-4 py-10">
      <div className="absolute right-4 top-4"><LanguageSwitcher /></div>
      <div className="w-full max-w-md rounded-lg border bg-surface p-6 shadow-pop">
        <div className="mb-5 flex items-center gap-2.5">
          <LogoMark />
          <span className="text-sm font-semibold">{PRODUCT_NAME} {t("WMS")}</span>
        </div>
        <h1 className="text-lg font-semibold tracking-tight">{t("Sign in")}</h1>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{t("Choose a role to see what each level of access can do.")}</p>

        {API_MODE ? (
          <form onSubmit={submitServer} className="mt-5 space-y-3.5">
            <Field label={t("Company")} required>
              <Input value={tenant} onChange={(e) => setTenant(e.target.value)} autoComplete="organization" required />
            </Field>
            <Field label={t("Work email")} required>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
            </Field>
            <Field label={t("Password")} required>
              <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            </Field>
            {needCode && (
              <Field label={t("Two-step code")} hint={t("From your authenticator app, or a recovery code.")} required>
                <Input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode="text" autoFocus required />
                <a href="/authenticatorapp" target="_blank" rel="noopener" className="mt-1 inline-block text-xs text-primary underline-offset-2 hover:underline">{t("No authenticator? Use TiTech Authenticator")}</a>
              </Field>
            )}
            {formError && <p role="alert" className="text-[13px] text-destructive">{formError}</p>}
            <Button type="submit" className="w-full" disabled={busy}>{busy ? t("Signing in…") : t("Sign in")}</Button>
            <p className="text-center text-[13px]"><Link href="/forgot-password" className="text-primary underline-offset-2 hover:underline">{t("Forgot your password?")}</Link></p>
          </form>
        ) : (
        <form onSubmit={submit} noValidate className="mt-5 space-y-3.5">
          <Field label={t("Full name")} error={errors.name} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </Field>
          <Field label={t("Work email")} error={errors.email} required>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </Field>
          <Field label={t("Role")} hint={DESCRIPTION[role]}>
            <Select value={role} onValueChange={(v) => setRole(v as AppRole)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    {r}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Button type="submit" className="w-full">
            {t("Sign in")}
          </Button>
        </form>
        )}

        {!API_MODE && <div className="mt-5 flex gap-2 rounded-md border bg-subtle p-3 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{t("Demo sign-in: there is no password and nothing leaves this browser. Real authentication and server-side permission checks arrive with the backend.")}</p>
        </div>}
      </div>
    </main>
  );
}
