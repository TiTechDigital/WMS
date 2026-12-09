"use client";

import * as React from "react";
import { Building2, Check, Link2, Unlink } from "lucide-react";
import { toast } from "sonner";
import { api, API_MODE } from "@/lib/api-session";
import type { CompanyAccount } from "@/lib/api-client";
import { ApiError } from "@/lib/api-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { useLoad } from "./use-load";
import { t as tr } from "@/lib/i18n";

/** Goes to another company with the same login. The page is reloaded so nothing of the company left behind stays on screen. */
export async function switchTo(userId: string) {
  try {
    await api.switchCompany(userId);
    window.location.assign("/");
  } catch (e) {
    toast.error(tr("Could not switch company"), { description: (e as Error).message });
  }
}

/** The companies linked to this login: switch, link another one, or unlink. */
export function CompaniesDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { data, reload } = useLoad(() => api.companies(), open && API_MODE);
  const [form, setForm] = React.useState({ tenant: "", email: "", password: "", code: "" });
  const [needCode, setNeedCode] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const list: CompanyAccount[] = data?.companies ?? [];

  const link = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      await api.linkCompany({ tenant: form.tenant.trim(), email: form.email.trim(), password: form.password, ...(form.code ? { code: form.code.trim() } : {}) });
      setForm({ tenant: "", email: "", password: "", code: "" }); setNeedCode(false);
      toast.success(tr("Company linked"));
      await reload();
    } catch (x) {
      if (x instanceof ApiError && x.code === "mfa_code_needed") setNeedCode(true);
      setErr((x as Error).message);
    } finally { setBusy(false); }
  };
  const unlink = async (c: CompanyAccount) => {
    try { await api.unlinkCompany(c.userId); toast.success(tr("Unlinked")); await reload(); } catch (x) { toast.error((x as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{tr("My companies")}</DialogTitle>
          <DialogDescription>{tr("One login for every company you work for. Each company keeps its own data and its own permissions for you.")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-5">
          <ul className="divide-y rounded-md border" data-testid="company-list">
            {list.map((c) => (
              <li key={c.userId} className="flex items-center gap-3 px-3 py-2">
                <Building2 className="size-4 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{c.company || c.slug}</div>
                  <div className="truncate text-2xs text-muted-foreground">{c.slug} · {c.email} · {c.role}</div>
                </div>
                {c.current ? <Badge tone="success"><Check className="size-3" /> {tr("Current")}</Badge> : (
                  <>
                    <Button size="sm" onClick={() => void switchTo(c.userId)}>{tr("Open")}</Button>
                    <Button size="icon" variant="ghost" aria-label={tr("Unlink {name}", { name: c.company || c.slug })} onClick={() => void unlink(c)}><Unlink /></Button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <form onSubmit={link} className="space-y-3 rounded-md border p-3">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold"><Link2 className="size-4" aria-hidden />{tr("Link another company")}</h3>
            <p className="text-2xs text-muted-foreground">{tr("Sign in to the other account once, here. Its password is checked and not kept.")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={tr("Company")} required><Input value={form.tenant} onChange={(e) => setForm({ ...form, tenant: e.target.value })} autoComplete="off" /></Field>
              <Field label={tr("Work email")} required><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" /></Field>
              <Field label={tr("Password")} required><Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="new-password" /></Field>
              {needCode && <Field label={tr("Two-step code")} required><Input inputMode="numeric" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} autoComplete="one-time-code" /></Field>}
            </div>
            {err && <p role="alert" className="text-2xs text-danger-text">{err}</p>}
            <Button type="submit" disabled={busy || !form.tenant || !form.email || !form.password}>{tr("Link company")}</Button>
          </form>
        </DialogBody>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>{tr("Close")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
