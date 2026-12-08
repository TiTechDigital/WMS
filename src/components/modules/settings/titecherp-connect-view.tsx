"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/shared/form-field";
import { api } from "@/lib/api-session";
import { t } from "@/lib/i18n";

/** Landing page of "Connect to Stokka" in TiTechERP: the admin checks who is asking and approves. No credential is shown or typed. */
export function TitechErpConnectView() {
  const router = useRouter();
  const params = useSearchParams();
  const returnUrl = params.get("return") ?? "";
  const callbackUrl = params.get("callback") ?? "";
  const state = params.get("state") ?? "";
  // Which ERP warehouse is asking. Each ERP warehouse gets its own connection, so pairing one never replaces another's credentials.
  const label = (params.get("label") ?? "").replace(/[^\w .\-/&()]/g, "").slice(0, 60);
  let host = "";
  try { host = new URL(returnUrl).host; } catch { /* shown as invalid below */ }
  const [sites, setSites] = useState<Awaited<ReturnType<typeof api.sites>>["sites"]>([]);
  const [siteId, setSiteId] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.sites().then((result) => {
      setSites(result.sites);
      if (result.sites.length === 1) setSiteId(result.sites[0].id);
    }).catch((error) => toast.error((error as Error).message));
  }, []);

  async function allow() {
    setBusy(true);
    try {
      const { redirectUrl } = await api.approveTitechErpPairing({ siteId, erpName: label ? `${host} (${label})` : host, returnUrl, callbackUrl, state });
      window.location.assign(redirectUrl);
    } catch (error) {
      toast.error((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg py-8">
      <Card>
        <CardHeader title={t("Connect TiTechERP")}
          description={host ? t("Allow this TiTechERP site to send orders to a Stokka warehouse and receive shipment updates.") : t("This link is not a valid connection request. Start again from TiTechERP.")} />
        {host && (
          <CardContent className="space-y-3">
            <p className="rounded-md border p-3 text-sm"><span className="text-muted-foreground">{t("ERP site")}: </span><strong>{host}</strong>{label && <><span className="text-muted-foreground"> · {t("ERP warehouse")}: </span><strong>{label}</strong></>}</p>
            <Field label={t("Warehouse")} required>
              <Select value={siteId} onValueChange={setSiteId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{sites.map((site) => <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <p className="text-sm text-muted-foreground">{t("Only continue if you started this from your own TiTechERP site.")}</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => router.replace("/settings")}>{t("Cancel")}</Button>
              <Button disabled={busy || !siteId} onClick={allow}>{t("Allow")}</Button>
            </div>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
