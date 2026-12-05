"use client";

import * as React from "react";
import { MapPin } from "lucide-react";
import { useWms } from "@/store/wms-store";
import { SectionTitle } from "@/components/shared/description-list";
import { suggestPutaway } from "@/lib/domain/putaway";
import type { InboundShipment } from "@/types";
import { t } from "@/lib/i18n";

/** Directed putaway: where each received line should go, with the reason. */
export function PutawayPlan({ shipment }: { shipment: InboundShipment }) {
  const { products, locations, inventory } = useWms();
  const plan = React.useMemo(
    () =>
      shipment.lines
        .map((l) => ({ line: l, qty: Math.max(0, l.received - l.damaged), product: products.find((p) => p.id === l.productId) }))
        .filter((x) => x.qty > 0 && x.product)
        .map((x) => ({ ...x, options: suggestPutaway(x.product!, x.qty, locations, inventory, 2) })),
    [shipment.lines, products, locations, inventory]
  );
  if (!plan.length) return null;

  return (
    <div>
      <SectionTitle>{t("Putaway plan")}</SectionTitle>
      <ul className="space-y-2" aria-label={t("Suggested putaway locations")}>
        {plan.map(({ line, qty, options }) => (
          <li key={line.sku} className="rounded-md border px-3 py-2 text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs">{line.sku}</span>
              <span className="tabular text-muted-foreground">{qty} {t("units")}</span>
            </div>
            {options.length === 0 ? (
              <p className="mt-1 text-xs text-warning-text">{t("No active location has room. Free up space or split the quantity.")}</p>
            ) : (
              <ul className="mt-1 space-y-0.5">
                {options.map((o, i) => (
                  <li key={o.location.id} className="flex items-center gap-2 text-xs">
                    <MapPin className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="font-mono">{o.location.code}</span>
                    {i === 0 && <span className="rounded bg-primary-soft px-1.5 text-2xs font-medium text-primary">{t("Best fit")}</span>}
                    <span className="text-muted-foreground">{o.reasons.join(" · ")}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
