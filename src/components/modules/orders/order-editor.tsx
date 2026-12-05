"use client";

import * as React from "react";
import { toast } from "sonner";
import { useWms } from "@/store/wms-store";
import { useAuth } from "@/store/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionTitle } from "@/components/shared/description-list";
import type { Order } from "@/types";
import { t } from "@/lib/i18n";

/** Change line quantities before picking starts. Saving releases reserved stock and returns the order to "new". */
export function OrderEditor({ order }: { order: Order }) {
  const { actions } = useWms();
  const { can } = useAuth();
  const [qty, setQty] = React.useState<string[]>(() => order.lines.map((l) => String(l.quantity)));
  const [error, setError] = React.useState("");
  React.useEffect(() => setQty(order.lines.map((l) => String(l.quantity))), [order.lines]);
  if (!["new", "allocated", "on_hold"].includes(order.status)) return null;
  const dirty = qty.some((q, i) => q !== String(order.lines[i]?.quantity));

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const err = actions.modifyOrderLines(order.id, qty.map((q) => (q.trim() === "" ? NaN : Number(q)))) as string | null | undefined;
    setError(err ?? "");
    if (err === null) toast.warning(t("{id} updated", { id: order.id }), { description: t("Stock was released. Allocate again to continue.") });
  };

  return (
    <form onSubmit={save} aria-label={t("Change quantities")} className="space-y-2">
      <SectionTitle>{t("Change quantities")}</SectionTitle>
      <ul className="space-y-1.5">
        {order.lines.map((l, i) => (
          <li key={`${l.sku}-${i}`} className="flex items-center justify-between gap-3 text-[13px]">
            <label htmlFor={`qty-${order.id}-${i}`} className="min-w-0 truncate">{l.sku} · {l.productName}</label>
            <Input id={`qty-${order.id}-${i}`} inputMode="numeric" value={qty[i] ?? ""} onChange={(e) => setQty((p) => p.map((v, j) => (j === i ? e.target.value : v)))} className="h-8 w-20 text-right" />
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">{t("Set a line to 0 to remove it. Reserved stock is released and the order returns to New.")}</p>
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" variant="outline" disabled={!dirty || !can("order.release")}>{t("Save quantities")}</Button>
        {error && <p role="alert" className="text-xs text-danger-text">{error}</p>}
      </div>
    </form>
  );
}
