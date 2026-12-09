"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { api } from "@/lib/api-session";
import type { StokkaShipping } from "@/lib/api-client";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { t } from "@/lib/i18n";

/** What this company pays through Stokka Shipping: the price rule, what is owed, and every label. Stokka's own cost is never shown here. */
export function StokkaShippingCard() {
  const [data, setData] = useState<StokkaShipping | null>(null);
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    const load = () => void Promise.all([api.stokkaShipping(), api.carrierAccounts()]).then(([s, a]) => { setData(s); setConnected(a.accounts.some((x) => x.kind === "stokka")); }).catch((e) => toast.error((e as Error).message));
    load();
    window.addEventListener("wms:carriers-changed", load);
    return () => window.removeEventListener("wms:carriers-changed", load);
  }, []);
  if (!data || !data.available) return null;
  const { terms } = data;
  const eur = (n: number) => formatCurrency(n, true);
  return (
    <Card>
      <CardHeader title={t("Stokka Shipping prices")} description={t("Ship with no carrier contract and no keys. You pay Stokka per label; Stokka pays the carrier.")} />
      <CardContent className="space-y-3 text-sm">
        <dl className="grid gap-2 md:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">{t("On top of the carrier price")}</dt><dd className="font-medium">+{terms.markupPct}%</dd></div>
          <div><dt className="text-xs text-muted-foreground">{t("Fee per parcel")}</dt><dd className="font-medium">{eur(terms.labelFee)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{t("Monthly fee")}</dt><dd className="font-medium">{eur(terms.monthlyFee)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{t("Open balance / limit")}</dt><dd className="font-medium">{eur(data.owed)} / {eur(terms.creditLimit)} {data.owed >= terms.creditLimit && <Badge tone="danger">{t("Limit reached")}</Badge>}</dd></div>
        </dl>
        {!connected && <p className="text-muted-foreground">{t("Add Stokka Shipping from Add carrier to start. The prices you see in Shipping already include these charges.")}</p>}
        {data.usage.length > 0 && (
          <table className="w-full text-xs"><thead><tr className="text-left text-muted-foreground"><th>{t("Date")}</th><th>{t("Label")}</th><th className="text-right">{t("Amount")}</th><th>{t("Status")}</th></tr></thead>
            <tbody>{data.usage.slice(0, 50).map((u) => <tr key={u.id}><td>{formatDateTime(u.createdAt)}</td><td>{u.description}</td><td className="text-right">{eur(u.price)}</td><td>{u.invoicedAt ? t("Invoiced") : t("Open")}</td></tr>)}</tbody></table>
        )}
      </CardContent>
    </Card>
  );
}
