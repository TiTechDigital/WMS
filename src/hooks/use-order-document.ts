"use client";
import * as React from "react";
import { toast } from "sonner";
import { api, API_MODE } from "@/lib/api-session";
import { useWms } from "@/store/wms-store";
import { defaultDesign, designError, renderDocumentHtml, type DocKind, type PrintData, type Row } from "@/lib/design";
import { defaultDesignFor, useDesigns } from "@/lib/design-store";
import { printDocumentHtml } from "@/lib/print-document";
import type { Order, Shipment } from "@/types";
import { t } from "@/lib/i18n";

/** What a document prints for an order held in the app (the demo, or a server order already loaded). */
export function documentData(o: Order, sh: Shipment | undefined, company: string, site: string): PrintData {
  const a = o.shippingAddress;
  const weight = sh ? sh.cartons.reduce((s, c) => s + c.weightKg, 0) : o.weightKg;
  const rows: Row[] = o.lines.map((l, i) => ({ line: i + 1, sku: l.sku, name: l.productName, barcode: "", quantity: l.quantity, shipped: sh ? l.quantity : l.picked, uom: "EA", lot: "", location: l.locationCode }));
  const units = rows.reduce((s, r) => s + Number(r.shipped || r.quantity), 0);
  const day = (iso: string) => iso.slice(0, 10);
  return {
    fields: {
      company, site, order: o.id, reference: o.id, date: day(sh?.createdAt ?? o.createdAt), customer: o.customerName,
      shipTo: [o.customerName, a.line1, [a.postalCode, a.city, a.state].filter(Boolean).join(" "), a.country].filter(Boolean).join("\n"),
      carrier: sh?.carrier ?? o.carrier, service: sh?.service ?? o.service, tracking: sh ? sh.cartons.map((c) => c.tracking).join(", ") : o.trackingNumber ?? "",
      parcels: String(sh?.cartons.length ?? o.cartons ?? ""), weightKg: weight ? String(Math.round(weight * 100) / 100) : "", notes: o.notes ?? "",
      docNumber: sh?.id ?? o.id, reason: "Vendita", incoterm: "", appearance: "", transportBy: sh?.carrier ?? o.carrier, transportDate: sh ? sh.createdAt.slice(0, 16).replace("T", " ") : "",
      totalLines: String(rows.length), totalUnits: String(units),
    },
    rows,
  };
}

/** Prints a packing slip or delivery note for an order, laid out by the company's own design (or the standard one). */
export function useOrderDocument() {
  const { orders, shipments, warehouse } = useWms();
  useDesigns();
  return React.useCallback(async (kind: DocKind, orderId: string) => {
    try {
      const design = defaultDesignFor(kind) ?? defaultDesign(kind);
      const bad = designError(design);
      if (bad) throw new Error(bad);
      let data: PrintData;
      if (API_MODE) data = await api.orderPrintData(orderId);
      else {
        const o = orders.find((x) => x.id === orderId);
        if (!o) throw new Error(t("Order not found."));
        const sh = shipments.filter((s) => s.orderId === orderId && s.status === "labelled").sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        data = documentData(o, sh, warehouse.name, warehouse.city);
      }
      await printDocumentHtml(renderDocumentHtml(design, data));
    } catch (e) { toast.error((e as Error).message); }
  }, [orders, shipments, warehouse]);
}
