"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { LogoMark, PRODUCT_NAME } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/shared/form-field";
import { API_MODE, api } from "@/lib/api-session";

function Shell({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) {
  return (
    <main id="main" className="flex min-h-screen items-center justify-center bg-subtle px-4 py-10">
      <div className="w-full max-w-md rounded-lg border bg-surface p-6 shadow-pop">
        <div className="mb-5 flex items-center gap-2.5">
          <LogoMark />
          <span className="text-sm font-semibold">{PRODUCT_NAME} WMS</span>
        </div>
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {intro && <p className="mt-0.5 text-[13px] text-muted-foreground">{intro}</p>}
        <div className="mt-5">{children}</div>
        <p className="mt-5 text-[13px]"><Link href="/login" className="text-primary underline-offset-2 hover:underline">Back to sign in</Link></p>
      </div>
    </main>
  );
}

const NEEDS_SERVER = "Password reset needs the live server. This demo has no passwords.";

export function ForgotPasswordView() {
  const [tenant, setTenant] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.forgotPassword(tenant.trim().toLowerCase(), email.trim());
      setDone(true);
    } catch (err) {
      setError((err as Error).message || "Could not send the email.");
    } finally {
      setBusy(false);
    }
  };

  if (!API_MODE) return <Shell title="Forgot password"><p className="text-[13px] text-muted-foreground">{NEEDS_SERVER}</p></Shell>;
  if (done)
    return (
      <Shell title="Check your email">
        <p role="status" className="text-[13px] text-muted-foreground">If an account exists for that company and address, we sent a link to choose a new password. It expires in one hour. Check the spam folder if you do not see it.</p>
      </Shell>
    );
  return (
    <Shell title="Forgot password" intro="Enter your company and work email. We will send you a link to choose a new password.">
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="Company" required>
          <Input value={tenant} onChange={(e) => setTenant(e.target.value)} autoComplete="organization" required />
        </Field>
        <Field label="Work email" required>
          <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required />
        </Field>
        {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</Button>
      </form>
    </Shell>
  );
}

export function ResetPasswordView() {
  const params = useSearchParams();
  const token = params.get("token") ?? "";
  const invited = params.get("invite") === "1";
  const [password, setPassword] = React.useState("");
  const [again, setAgain] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [done, setDone] = React.useState(false);
  const [error, setError] = React.useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (password.length < 10) return setError("Use at least 10 characters.");
    if (password !== again) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      await api.resetPassword(token, password);
      setDone(true);
    } catch (err) {
      setError((err as Error).message || "Could not change the password.");
    } finally {
      setBusy(false);
    }
  };

  if (!API_MODE) return <Shell title="Choose a new password"><p className="text-[13px] text-muted-foreground">{NEEDS_SERVER}</p></Shell>;
  if (!token) return <Shell title="Choose a new password"><p role="alert" className="text-[13px] text-destructive">This link is incomplete. Open the link from the email again, or ask for a new one.</p></Shell>;
  if (done)
    return (
      <Shell title={invited ? "You are all set" : "Password changed"}>
        <p role="status" className="text-[13px] text-muted-foreground">{invited ? "Your password is saved. Sign in with your company code, your work email and this password." : "Your password was changed and you were signed out everywhere. Sign in with the new one."}</p>
      </Shell>
    );
  return (
    <Shell title={invited ? "Choose your password" : "Choose a new password"} intro={invited ? "Welcome. Choose a password to finish creating your account. At least 10 characters." : "At least 10 characters. A few random words is a good password."}>
      <form onSubmit={submit} className="space-y-3.5">
        <Field label="New password" required>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
        </Field>
        <Field label="Repeat the password" required>
          <Input type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" required />
        </Field>
        {error && <p role="alert" className="text-[13px] text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Saving…" : invited ? "Save password" : "Change password"}</Button>
      </form>
    </Shell>
  );
}
