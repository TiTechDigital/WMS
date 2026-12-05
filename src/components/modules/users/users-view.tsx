"use client";

import * as React from "react";
import { toast } from "sonner";
import { Mail, Pencil, Plus, UserCheck, UserX } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { API_MODE } from "@/lib/api-mode";
import { api } from "@/lib/api-session";
import type { ManagedUser } from "@/lib/api-client";
import { type AppRole } from "@/lib/domain/permissions";
import { accessDiff, effectiveModules, MODULES, ROLE_MODULES, type ModuleKey } from "@/lib/domain/modules";
import { NAVIGATION } from "@/lib/navigation";
import { useAuth } from "@/store/auth";

type Site = { id: string; code: string; name: string };

const ROLE_INFO: Record<AppRole, { label: string; blurb: string }> = {
  Operator: { label: "Worker (Operator)", blurb: "Works on the floor: picks, receives, moves and counts stock. Sees no money, rules or settings." },
  Supervisor: { label: "Shift supervisor", blurb: "Leads a team: releases orders, assigns tasks, blocks stock and starts counts." },
  Manager: { label: "Warehouse manager", blurb: "Runs the warehouse: approves adjustments, sets rules, draws the floor plan, sees costs and billing." },
  Admin: { label: "Administrator", blurb: "Everything, plus creating people and company settings." },
  Viewer: { label: "Read-only", blurb: "Can look at numbers and reports but cannot change anything." },
};
const ROLE_ORDER: AppRole[] = ["Operator", "Supervisor", "Manager", "Admin", "Viewer"];

const TITLE = new Map(NAVIGATION.flatMap((s) => s.items).map((i) => [i.href.slice(1), i.title]));
const GROUPS = NAVIGATION.map((s) => ({ title: s.title, items: s.items.map((i) => i.href.slice(1)).filter((m): m is ModuleKey => (MODULES as readonly string[]).includes(m)) })).filter((g) => g.items.length > 0);

interface Draft { id?: string; email: string; name: string; role: AppRole; siteIds: string[]; modules: Set<string> }
const blank = (sites: Site[]): Draft => ({ email: "", name: "", role: "Operator", siteIds: sites.slice(0, 1).map((s) => s.id), modules: new Set(ROLE_MODULES.Operator) });

export function UsersView() {
  const { can, user: me } = useAuth();
  const [users, setUsers] = React.useState<ManagedUser[] | null>(null);
  const [sites, setSites] = React.useState<Site[]>([]);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");

  const load = React.useCallback(async () => {
    try {
      const [u, s] = await Promise.all([api.users(), api.sites()]);
      setUsers(u.users); setSites(s.sites);
    } catch (e) { setUsers([]); toast.error((e as Error).message); }
  }, []);
  React.useEffect(() => { if (API_MODE && can("users.manage")) void load(); }, [load, can]);

  if (!API_MODE) return <div className="space-y-4"><PageHeader title="Users & Access" description="Invite people and choose what each of them can see" /><EmptyState title="Needs the server" description="People and their access live on the server. This demo runs without one, so there is nothing to manage here." /></div>;
  if (!can("users.manage")) return <EmptyState title="Administrators only" description="Ask an administrator of your company to add or change people." />;

  const siteName = (id: string) => sites.find((s) => s.id === id)?.code ?? "?";
  const status = (u: ManagedUser) => (!u.active ? { tone: "neutral" as const, text: "Deactivated" } : !u.passwordSet ? { tone: "warning" as const, text: "Invited" } : { tone: "success" as const, text: "Active" });

  const open = (u?: ManagedUser) => {
    setError("");
    setDraft(u ? { id: u.id, email: u.email, name: u.name, role: u.role as AppRole, siteIds: u.siteIds, modules: effectiveModules(u.role as AppRole, u) } : blank(sites));
  };
  const pickRole = (role: AppRole) => setDraft((d) => d && { ...d, role, modules: new Set(ROLE_MODULES[role]) });
  const toggle = (m: string, on: boolean) => setDraft((d) => { if (!d) return d; const next = new Set(d.modules); if (on) next.add(m); else next.delete(m); return { ...d, modules: next }; });
  const toggleSite = (id: string, on: boolean) => setDraft((d) => d && { ...d, siteIds: on ? [...d.siteIds, id] : d.siteIds.filter((x) => x !== id) });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setBusy(true); setError("");
    const access = accessDiff(draft.role, draft.modules);
    try {
      if (draft.id) {
        await api.updateUser(draft.id, { name: draft.name.trim(), role: draft.role, siteIds: draft.siteIds, ...access });
        toast.success("Changes saved");
      } else {
        const r = await api.inviteUser({ email: draft.email.trim(), name: draft.name.trim(), role: draft.role, siteIds: draft.siteIds, ...access });
        if (r.mailSent) toast.success(`Invitation sent to ${draft.email.trim()}`);
        else toast.warning(`Account created, but the email was not sent (${r.mailProblem ?? "unknown reason"}). Use "Send invitation again" later.`);
      }
      setDraft(null);
      await load();
    } catch (err) { setError((err as Error).message); } finally { setBusy(false); }
  };

  const setActive = async (u: ManagedUser, active: boolean) => {
    try { await api.updateUser(u.id, { active }); toast.success(active ? `${u.name} can sign in again` : `${u.name} was signed out and can no longer sign in`); await load(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const resend = async (u: ManagedUser) => {
    try { await api.resendInvite(u.id); toast.success(u.passwordSet ? `Password link sent to ${u.email}` : `Invitation sent again to ${u.email}`); }
    catch (e) { toast.error((e as Error).message); }
  };

  const baseline = draft ? new Set<string>(ROLE_MODULES[draft.role]) : new Set<string>();
  const changes = draft ? accessDiff(draft.role, draft.modules) : null;

  return (
    <div className="space-y-4">
      <PageHeader title="Users & Access" description="Create accounts and choose what each person can see. People pick their own password from an email." actions={<Button onClick={() => open()}><Plus /> Add person</Button>} />

      {users === null ? <div className="h-40 animate-pulse rounded-lg bg-accent/60" /> : users.length === 0 ? <EmptyState title="No people yet" description="Add the first person to give them access." /> : (
        <div className="overflow-x-auto rounded-lg border bg-surface shadow-card">
          <table className="w-full text-sm" data-testid="users-table">
            <thead className="border-b bg-subtle text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2 font-medium">Person</th><th className="px-3 py-2 font-medium">Role</th><th className="px-3 py-2 font-medium">Sites</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 text-right font-medium">Actions</th></tr>
            </thead>
            <tbody className="divide-y">
              {users.map((u) => {
                const st = status(u);
                const mine = u.email === me?.email;
                const custom = u.extraModules.length + u.hiddenModules.length;
                return (
                  <tr key={u.id} data-testid={`user-row-${u.email}`}>
                    <td className="px-3 py-2"><div className="font-medium">{u.name}{mine && <span className="ml-1.5 text-xs font-normal text-muted-foreground">(you)</span>}</div><div className="text-xs text-muted-foreground">{u.email}</div></td>
                    <td className="px-3 py-2"><div>{ROLE_INFO[u.role as AppRole]?.label ?? u.role}</div>{custom > 0 && <div className="text-xs text-muted-foreground">{custom} screen{custom > 1 ? "s" : ""} adjusted</div>}</td>
                    <td className="px-3 py-2 text-xs">{u.siteIds.map(siteName).join(", ")}</td>
                    <td className="px-3 py-2"><Badge tone={st.tone} dot>{st.text}</Badge></td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" onClick={() => open(u)} aria-label={`Edit ${u.name}`}><Pencil /> Edit</Button>
                        {u.active && <Button variant="ghost" size="sm" onClick={() => resend(u)} aria-label={`${u.passwordSet ? "Send password link to" : "Send invitation again to"} ${u.name}`}><Mail /> {u.passwordSet ? "Password link" : "Send again"}</Button>}
                        {!mine && (u.active
                          ? <Button variant="ghost" size="sm" onClick={() => setActive(u, false)} aria-label={`Deactivate ${u.name}`}><UserX /> Deactivate</Button>
                          : <Button variant="ghost" size="sm" onClick={() => setActive(u, true)} aria-label={`Reactivate ${u.name}`}><UserCheck /> Reactivate</Button>)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={!!draft} onOpenChange={(o) => { if (!o) setDraft(null); }}>
        <DialogContent size="lg">
          {draft && (
            <form onSubmit={save} aria-label={draft.id ? "Edit person" : "Add person"} data-testid="user-form" className="flex min-h-0 flex-1 flex-col">
              <DialogHeader>
                <DialogTitle>{draft.id ? `Edit ${draft.name}` : "Add a person"}</DialogTitle>
                <DialogDescription>{draft.id ? "Changes apply the next time the person opens a screen." : "They get an email with a link to choose their own password. You never see it."}</DialogDescription>
              </DialogHeader>
              <DialogBody className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-xs">Full name<Input required value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="mt-1" /></label>
                  <label className="block text-xs">Work email<Input required type="email" disabled={!!draft.id} value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} className="mt-1" /></label>
                </div>

                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-medium">Role</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {ROLE_ORDER.map((r) => (
                      <label key={r} className={`flex cursor-pointer gap-2 rounded-md border p-2.5 text-xs ${draft.role === r ? "border-primary bg-primary-soft" : "bg-surface"}`}>
                        <input type="radio" name="role" className="mt-0.5" checked={draft.role === r} onChange={() => pickRole(r)} />
                        <span><span className="block text-[13px] font-medium">{ROLE_INFO[r].label}</span><span className="text-muted-foreground">{ROLE_INFO[r].blurb}</span></span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-medium">Sites they can work in</legend>
                  <div className="flex flex-wrap gap-3">
                    {sites.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-sm"><Checkbox checked={draft.siteIds.includes(s.id)} onCheckedChange={(c) => toggleSite(s.id, c === true)} aria-label={`Site ${s.code}`} /> {s.name} <span className="text-xs text-muted-foreground">{s.code}</span></label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="space-y-2">
                  <legend className="text-xs font-medium">Screens in their menu {draft.role === "Admin" && <span className="font-normal text-muted-foreground">(an Administrator always sees everything)</span>}</legend>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {GROUPS.map((g) => (
                      <div key={g.title} className="space-y-1">
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</div>
                        {g.items.map((m) => (
                          <label key={m} className="flex items-center gap-2 text-[13px]">
                            <Checkbox disabled={draft.role === "Admin"} checked={draft.modules.has(m)} onCheckedChange={(c) => toggle(m, c === true)} aria-label={TITLE.get(m) ?? m} />
                            {TITLE.get(m) ?? m}
                            {draft.modules.has(m) !== baseline.has(m) && <span className="text-[10px] text-primary-text">{draft.modules.has(m) ? "added" : "removed"}</span>}
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {changes && changes.extraModules.length + changes.hiddenModules.length > 0 ? `${changes.extraModules.length} added and ${changes.hiddenModules.length} removed compared with the role. ` : "Matches the role. "}
                    Changing the role resets this list. Seeing a screen does not let someone do more there: what a person may do still follows their role.
                  </p>
                </fieldset>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              </DialogBody>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDraft(null)}>Cancel</Button>
                <Button type="submit" disabled={busy || draft.siteIds.length === 0}>{busy ? "Saving…" : draft.id ? "Save changes" : "Send invitation"}</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

