"use client";

import * as React from "react";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import { toAdjustment, toAppointment, toCycleCount, toInbound, toInspection, toInventory, toLocation, toOrder, toProduct, customersFromOrders, mergeCustomers, toLpn, toPickTask, toDocument, toInvoice, toKit, toKitBuild, toRateCard, toReturn, toSerial, toShipment, toTransfer, withShipments } from "@/lib/api-mappers";
import { useAuth } from "@/store/auth";
import { useWms } from "@/store/wms-store";
import type { Employee, LedgerEntry, Supplier, WarehouseId } from "@/types";

/** In API mode, loads server state into the store after sign-in and whenever an action asks for a refresh. Renders nothing. */
export function ApiSync() {
  const { status } = useAuth();
  const { hydrate, warehouseId, setWarehouseId } = useWms();
  const wh = React.useRef(warehouseId);
  wh.current = warehouseId;

  const loadSeq = React.useRef(0);
  const load = React.useCallback(async () => {
    const seq = ++loadSeq.current;
    const now = new Date().toISOString();
    // Fill fresh maps while loading and swap them in one synchronous step, so a click mid-reload never sees empty ids.
    const fresh = { siteIds: new Map<string, string>(), orderIds: new Map<string, string>(), inboundIds: new Map<string, string>(), inboundLineIds: new Map<string, string>(), inboundReceived: new Map<string, number>(), transferIds: new Map<string, string>(), adjustmentIds: new Map<string, string>(), returnIds: new Map<string, string>(), countIds: new Map<string, string>(), shipmentIds: new Map<string, string>(), appointmentIds: new Map<string, string>(), inspectionIds: new Map<string, string>(), invoiceIds: new Map<string, string>(), documentIds: new Map<string, string>(), lpnIds: new Map<string, string>(), taskIds: new Map<string, string>(), orderLineIds: new Map<string, string>(), taskLines: new Map<string, string>(), locationIds: new Map<string, { id: string; code: string; type: string }[]>() };
    const [{ sites }, { products: rawProducts }, kitList] = await Promise.all([api.sites(), api.products(), api.kits()]);
    // Invoices are for managers only: other roles get an empty list rather than a failed load.
    const [rulesRes, sup, cus, emp] = await Promise.all([api.rules().catch(() => ({ rules: null })), api.master("supplier"), api.master("customer"), api.master("employee")]);
    const [cardRes, invRes] = await Promise.all([api.rateCard().catch(() => null), api.invoices().catch(() => ({ invoices: [] as Record<string, unknown>[] }))]);
    const products = rawProducts.map((r) => toProduct(r, now));
    const byId = new Map(products.map((p) => [p.id, p]));
    const inventory = [], locations = [], ledger: LedgerEntry[] = [], orders = [], inbound = [], transfers = [], adjustments = [], returns = [], counts = [], shipments = [], appointments = [], inspections = [], serials = [], kitBuilds = [], documents = [], lpns = [], pickTasks = [];
    const perSite = await Promise.all(sites.map((s) => Promise.all([api.inventory(s.id), api.siteLocations(s.id), api.ledger(s.id, 200), api.orders(s.id), api.inbound(s.id), api.transferOrders(s.id), api.adjustments(s.id), api.rmas(s.id), api.counts(s.id), api.shipments(s.id), api.appointments(s.id), api.inspections(s.id), api.serials(s.id), api.kitBuilds(s.id), api.documents(s.id), api.lpns(s.id), api.pickTasks(s.id)])));
    for (const [idx, s] of sites.entries()) {
      fresh.siteIds.set(s.code, s.id);
      const [inv, loc, led, ord, inb, trf, adj, rma, cnt, shp, apt, qc, srl, kb, docs, lp, pt] = perSite[idx];
      const wid = s.code as WarehouseId;
      const onHand = new Map<string, number>();
      for (const r of inv.inventory) onHand.set(String(r.locationId), (onHand.get(String(r.locationId)) ?? 0) + Number(r.total));
      inventory.push(...inv.inventory.map((r) => toInventory(r, wid, byId.get(String(r.productId)), now)));
      locations.push(...loc.locations.map((r) => toLocation(r, wid, onHand.get(String(r.id)) ?? 0, now)));
      fresh.locationIds.set(s.code, loc.locations.map((r) => ({ id: String(r.id), code: String(r.code), type: String(r.type) })));
      for (const r of ord.orders) { fresh.orderIds.set(String(r.number), String(r.id)); ((r.lines ?? []) as Record<string, unknown>[]).forEach((l, i) => fresh.orderLineIds.set(`${String(r.number)}|${i}`, String(l.id))); orders.push(toOrder(r, wid, now)); }
      for (const r of inb.inbound) {
        fresh.inboundIds.set(String(r.number), String(r.id));
        for (const l of r.lines as Record<string, unknown>[]) { fresh.inboundLineIds.set(`${String(r.number)}|${String(l.sku)}`, String(l.id)); fresh.inboundReceived.set(`${String(r.number)}|${String(l.sku)}`, Number(l.received)); }
        inbound.push(toInbound(r, wid, now));
      }
      for (const r of trf.transfers) { fresh.transferIds.set(String(r.number), String(r.id)); transfers.push(toTransfer(r, wid)); }
      for (const r of adj.adjustments) { const a = toAdjustment(r, wid); fresh.adjustmentIds.set(a.id, String(r.id)); adjustments.push(a); }
      for (const r of rma.returns) { fresh.returnIds.set(String(r.number), String(r.id)); returns.push(toReturn(r, wid)); }
      for (const r of cnt.counts) { fresh.countIds.set(String(r.number), String(r.id)); counts.push(toCycleCount(r, wid)); }
      for (const r of shp.shipments) { fresh.shipmentIds.set(String(r.number), String(r.id)); shipments.push(toShipment(r, wid)); }
      for (const r of apt.appointments) { fresh.appointmentIds.set(String(r.number), String(r.id)); appointments.push(toAppointment(r, wid)); }
      for (const r of qc.inspections) { fresh.inspectionIds.set(String(r.number), String(r.id)); inspections.push(toInspection(r, wid)); }
      serials.push(...srl.serials.map((r) => toSerial(r, wid)));
      for (const r of docs.documents) { fresh.documentIds.set(String(r.number), String(r.id)); documents.push(toDocument(r, wid)); }
      for (const r of lp.lpns) { fresh.lpnIds.set(String(r.number), String(r.id)); lpns.push(toLpn(r, wid)); }
      for (const r of pt.tasks) {
        fresh.taskIds.set(String(r.number), String(r.id));
        ((r.lines ?? []) as Record<string, unknown>[]).forEach((l, i) => fresh.taskLines.set(`${String(r.number)}|${i}`, String(l.id)));
        pickTasks.push(toPickTask(r, wid));
      }
      kitBuilds.push(...kb.builds.map((r) => toKitBuild(r, wid)));
      const codeOf = new Map(inv.inventory.map((r) => [String(r.id), String(r.locationCode)]));
      ledger.push(...led.entries.map((e): LedgerEntry => ({ id: String(e.id), timestamp: new Date(String(e.createdAt)).toISOString(), warehouseId: wid, inventoryId: String(e.inventoryId), sku: String(e.sku), lot: String(e.lot ?? ""), locationCode: codeOf.get(String(e.inventoryId)) ?? "", delta: Number(e.delta), balance: Number(e.balance), reason: String(e.reason), ref: String(e.ref ?? ""), actor: "" })));
    }
    const invoices = invRes.invoices.map((r) => { fresh.invoiceIds.set(String(r.number), String(r.id)); return toInvoice(r); });
    if (seq !== loadSeq.current) return; // a newer reload started meanwhile; its answer is fresher than this one
    for (const k of Object.keys(fresh) as (keyof typeof fresh)[]) { const t = apiSession[k] as Map<unknown, unknown>; t.clear(); for (const [a, b] of fresh[k] as Map<unknown, unknown>) t.set(a, b); }
    hydrate({ products, locations, inventory, ledger, orders: withShipments(orders, shipments), inbound, transfers, adjustments, returns, counts, shipments, appointments, inspections, serials, kits: kitList.kits.map(toKit), kitBuilds, documents, lpns, pickTasks, invoices, rateCard: cardRes ? toRateCard(cardRes.rateCard) : undefined, customers: mergeCustomers(cus.records, customersFromOrders(orders)), suppliers: sup.records as unknown as Supplier[], employees: emp.records as unknown as Employee[], rules: rulesRes.rules });
    if (sites.length && !sites.some((s) => s.code === wh.current)) setWarehouseId(sites[0].code as WarehouseId);
  }, [hydrate, setWarehouseId]);

  React.useEffect(() => {
    if (!API_MODE) return;
    apiSession.refresh = load;
    if (status === "authed") load().catch((e: Error) => toast.error("Could not load data from the server", { description: e.message }));
  }, [status, load]);

  // Live updates: the server says "something changed", we reload through the normal API (so permissions still apply).
  React.useEffect(() => {
    if (!API_MODE || status !== "authed" || typeof EventSource === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const es = new EventSource("/api/events", { withCredentials: true });
    // (Re)connecting may have missed changes, so catch up once the stream is open.
    es.addEventListener("open", () => { load().catch(() => undefined); });
    es.addEventListener("change", () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; load().catch(() => undefined); }, 250);
    });
    return () => { if (timer) clearTimeout(timer); es.close(); };
  }, [status, load]);

  return null;
}
