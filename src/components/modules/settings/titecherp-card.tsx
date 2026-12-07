"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import { t } from "@/lib/i18n";

export function TitechErpCard() {
  const [sites, setSites] = useState<Awaited<ReturnType<typeof api.sites>>["sites"]>([]);
  const [connections, setConnections] = useState<Awaited<ReturnType<typeof api.titechErpConnections>>["connections"]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [siteId, setSiteId] = useState("");
  const [erpName, setErpName] = useState("");
  const [callbackUrl, setCallbackUrl] = useState("");
  const [credentials, setCredentials] = useState<Awaited<ReturnType<typeof api.connectTitechErp>> | null>(null);
  const load = useCallback(async () => {
    const [warehouses, paired] = await Promise.all([api.sites(), api.titechErpConnections()]);
    setSites(warehouses.sites);
    setConnections(paired.connections);
  }, []);
  const fail = (error: unknown) => toast.error((error as Error).message);
  useEffect(() => { void load().catch(fail); }, [load]);

  async function connect() {
    setBusy(true);
    try {
      setCredentials(await api.connectTitechErp({
        siteId, erpName: erpName.trim(), callbackUrl: callbackUrl.trim() || undefined,
      }));
      await load();
    } catch (error) {
      fail(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader title="TiTechERP" description={t("Connect a warehouse to your TiTechERP site.")}
        actions={<Button size="sm" onClick={() => {
          setSiteId(""); setErpName(""); setCallbackUrl(""); setCredentials(null); setOpen(true);
        }}>{t("Connect TiTechERP")}</Button>} />
      <CardContent className="space-y-2">
        {connections.map((connection) => (
          <div key={connection.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <span>{connection.erpName} · {sites.find((site) => site.id === connection.siteId)?.name}
              {" · "}{connection.active ? t("Connected") : t("Disconnected")}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => {
                setSiteId(connection.siteId); setErpName(connection.erpName);
                setCallbackUrl(connection.callbackUrl ?? ""); setCredentials(null); setOpen(true);
              }}>{t("Rotate token")}</Button>
              {connection.active && <Button size="sm" variant="ghost" disabled={busy} onClick={async () => {
                setBusy(true);
                try { await api.disconnectTitechErp(connection.id); await load(); }
                catch (error) { fail(error); }
                finally { setBusy(false); }
              }}>{t("Disconnect")}</Button>}
            </div>
          </div>
        ))}
      </CardContent>
      <Dialog open={open} onOpenChange={(value) => { if (!busy) { setOpen(value); if (!value) setCredentials(null); } }}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>{credentials ? t("Copy your credentials") : t("Connect TiTechERP")}</DialogTitle>
            <DialogDescription>{credentials
              ? t("These credentials are shown once. Enter them in TiTechERP’s Stokka Connection settings.")
              : t("Pairing again with the same ERP name and warehouse replaces the previous credentials.")}</DialogDescription>
          </DialogHeader>
          <DialogBody className="space-y-3">
            {credentials ? (
              <>
                <Field label={t("Connection ID")}><Input readOnly value={credentials.id} /></Field>
                <Field label={t("Token")}><Input readOnly value={credentials.token} onFocus={(event) => event.currentTarget.select()} /></Field>
                {credentials.webhookSecret && <Field label={t("Webhook signing secret")}><Input readOnly value={credentials.webhookSecret} onFocus={(event) => event.currentTarget.select()} /></Field>}
              </>
            ) : (
              <>
                <Field label={t("Warehouse")} required>
                  <Select value={siteId} onValueChange={setSiteId}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{sites.map((site) => <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label={t("ERP site name")} required><Input value={erpName} onChange={(event) => setErpName(event.target.value)} maxLength={80} /></Field>
                <Field label={t("Shipment callback URL")}><Input type="url" value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} placeholder="https://erp.example.com/api/method/erpnext.erpnext_integrations.stokka.shipment_webhook" /></Field>
              </>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" disabled={busy} onClick={() => { setOpen(false); setCredentials(null); }}>{credentials ? t("Done") : t("Cancel")}</Button>
            {!credentials && <Button disabled={busy || !siteId || !erpName.trim()} onClick={connect}>{t("Connect")}</Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
