"use client";

import * as React from "react";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import type { ApiKeyRow } from "@/lib/api-client";
import { formatRelative } from "@/lib/format";
import { t } from "@/lib/i18n";
import { useAuth } from "@/store/auth";

const SCOPE_LABEL: Record<string, () => string> = {
  "products:read": () => t("Read products"), "products:write": () => t("Create and update products"), "stock:read": () => t("Read stock levels"),
  "orders:read": () => t("Read orders"), "orders:write": () => t("Create and cancel orders"), "inbound:read": () => t("Read inbound deliveries"), "shipments:read": () => t("Read shipments and tracking"), "inbound:write": () => t("Announce inbound deliveries"),
  "webhooks:manage": () => t("Manage webhooks"), "edi:read": () => t("Collect EDI messages"), "edi:write": () => t("Send EDI messages"),
};

/** Keys for customers' own systems. The secret is shown once, when the key is made. */
export function ApiKeysCard() {
  const { can } = useAuth();
  const [rows, setRows] = React.useState<ApiKeyRow[]>([]);
  const [scopes, setScopes] = React.useState<string[]>([]);
  const [sites, setSites] = React.useState<{ id: string; code: string; name: string }[]>([]);
  const [open, setOpen] = React.useState(false);
  const [draft, setDraft] = React.useState({ name: "", scopes: [] as string[], siteId: "all", expires: "" });
  const [secret, setSecret] = React.useState<string | null>(null);
  const load = React.useCallback(() => {
    api.apiKeys().then((r) => { setRows(r.keys); setScopes(r.scopes); }).catch(() => undefined);
    api.sites().then((r) => setSites(r.sites)).catch(() => undefined);
  }, []);
  React.useEffect(() => { load(); }, [load]);
  if (!can("settings.edit")) return null;
  const fail = (e: unknown) => toast.error((e as Error).message);
  const toggle = (s: string) => setDraft((d) => ({ ...d, scopes: d.scopes.includes(s) ? d.scopes.filter((x) => x !== s) : [...d.scopes, s] }));
  const base = typeof window === "undefined" ? "" : `${window.location.origin}/api/v1`;
  return (
    <Card>
      <CardHeader title={t("API keys")} description={t("Let your own systems read stock, send orders and receive events. Each key has only the permissions you tick, and can be limited to one site.")}
        actions={<Button size="sm" onClick={() => { setDraft({ name: "", scopes: ["products:read", "stock:read", "orders:read"], siteId: "all", expires: "" }); setSecret(null); setOpen(true); }}><Plus /> {t("New key")}</Button>} />
      <CardContent className="space-y-2">
        <p className="text-sm text-muted-foreground">{t("Address")}: <span className="font-mono">{base}</span> · <a className="underline" href={`${base}/openapi.json`} target="_blank" rel="noreferrer">{t("API description (OpenAPI)")}</a></p>
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t("No API keys yet.")}</p>}
        {rows.map((k) => (
          <div key={k.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm" data-testid="api-key">
            <span className="font-medium">{k.name}</span>
            <span className="font-mono text-xs">{k.prefix}…</span>
            {k.revokedAt && <Badge tone="danger">{t("Revoked")}</Badge>}
            {k.siteId && <Badge tone="neutral">{sites.find((s) => s.id === k.siteId)?.code ?? t("One site")}</Badge>}
            <span className="text-xs text-muted-foreground">{k.scopes.map((s) => (SCOPE_LABEL[s] ?? (() => s))()).join(", ")}</span>
            <span className="text-xs text-muted-foreground">{k.lastUsedAt ? t("Last used {when}", { when: formatRelative(k.lastUsedAt) }) : t("Never used")}{k.expiresAt ? ` · ${t("expires {when}", { when: new Date(k.expiresAt).toLocaleDateString() })}` : ""}</span>
            {!k.revokedAt && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => api.revokeApiKey(k.id).then(() => { toast.success(t("Key revoked")); load(); }).catch(fail)}>{t("Revoke")}</Button>}
          </div>
        ))}
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{secret ? t("Copy your key now") : t("New API key")}</DialogTitle>
            <DialogDescription>{secret ? t("It is shown only once. Stokka keeps just a fingerprint, so a lost key cannot be recovered, only replaced.") : t("Choose what this key may do.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {secret ? (
              <Field label={t("API key")}><Input readOnly value={secret} className="font-mono" data-testid="api-key-secret" onFocus={(e) => e.currentTarget.select()} /></Field>
            ) : (
              <>
                <Field label={t("Name")} required><Input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Customer ERP" /></Field>
                <Field label={t("Site")}>
                  <Select value={draft.siteId} onValueChange={(v) => setDraft({ ...draft, siteId: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent><SelectItem value="all">{t("All my sites")}</SelectItem>{sites.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label={t("Expires on (optional)")}><Input type="date" value={draft.expires} onChange={(e) => setDraft({ ...draft, expires: e.target.value })} /></Field>
                <fieldset className="space-y-1"><legend className="text-sm font-medium">{t("Permissions")}</legend>
                  {scopes.map((s) => <label key={s} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.scopes.includes(s)} onChange={() => toggle(s)} />{(SCOPE_LABEL[s] ?? (() => s))()}</label>)}
                </fieldset>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>{secret ? t("Done") : t("Cancel")}</Button>
            {!secret && <Button disabled={!draft.name.trim() || draft.scopes.length === 0} onClick={() => api.createApiKey({ name: draft.name.trim(), scopes: draft.scopes, siteId: draft.siteId === "all" ? null : draft.siteId, expiresAt: draft.expires ? new Date(`${draft.expires}T23:59:59`).toISOString() : null }).then((r) => { setSecret(r.key); load(); }).catch(fail)}>{t("Create key")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
