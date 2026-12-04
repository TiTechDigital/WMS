"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/store/auth";
import { LogoMark, PRODUCT_NAME } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { ROLES, type AppRole } from "@/lib/domain/permissions";

const DESCRIPTION: Record<AppRole, string> = {
  Viewer: "Read-only access to every screen.",
  Operator: "Receive, pick, pack, transfer, count and process returns.",
  Supervisor: "Operator, plus release orders, manage counts and edit the catalog.",
  Manager: "Supervisor, plus approve adjustments and count variances.",
  Admin: "Manager, plus system settings.",
};

const safeNext = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/dashboard");

export function LoginView() {
  const { signIn, status } = useAuth();
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<AppRole>("Manager");
  const [errors, setErrors] = React.useState<{ name?: string; email?: string }>({});

  React.useEffect(() => {
    if (status === "authed") router.replace(next);
  }, [status, next, router]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const errs: typeof errors = {};
    if (!name.trim()) errs.name = "Enter your name.";
    if (!/^\S+@\S+\.\S+$/.test(email)) errs.email = "Enter a valid email address.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    signIn({ name: name.trim(), email: email.trim(), role });
    router.replace(next);
  };

  return (
    <main id="main" className="flex min-h-screen items-center justify-center bg-subtle px-4 py-10">
      <div className="w-full max-w-md rounded-lg border bg-surface p-6 shadow-pop">
        <div className="mb-5 flex items-center gap-2.5">
          <LogoMark />
          <span className="text-sm font-semibold">{PRODUCT_NAME} WMS</span>
        </div>
        <h1 className="text-lg font-semibold tracking-tight">Sign in</h1>
        <p className="mt-0.5 text-[13px] text-muted-foreground">Choose a role to see what each level of access can do.</p>

        <form onSubmit={submit} noValidate className="mt-5 space-y-3.5">
          <Field label="Full name" error={errors.name} required>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" />
          </Field>
          <Field label="Work email" error={errors.email} required>
            <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
          </Field>
          <Field label="Role" hint={DESCRIPTION[role]}>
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
            Sign in
          </Button>
        </form>

        <div className="mt-5 flex gap-2 rounded-md border bg-subtle p-3 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>Demo sign-in: there is no password and nothing leaves this browser. Real authentication and server-side permission checks arrive with the backend.</p>
        </div>
      </div>
    </main>
  );
}
