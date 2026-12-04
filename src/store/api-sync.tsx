"use client";

import * as React from "react";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import { toAdjustment, toAppointment, toCycleCount, toInbound, toInspection, toInventory, toLocation, toOrder, toProduct, toReturn, toShipment, toTransfer, withShipments } from "@/lib/api-mappers";
import { useAuth } from "@/store/auth";
import { useWms } from "@/store/wms-store";
import type { LedgerEntry, WarehouseId } from "@/types";

/** In API mode, loads server state into the store after sign-in and whenever an action asks for a refresh. Renders nothing. */
export function ApiSync() {
  const { status } = useAuth();
  const { hydrate, warehouseId, setWarehouseId } = useWms();
  const wh = React.useRef(warehouseId);
  wh.current = warehouseId;

  const load = React.useCallback(async () => {
    const now = new Date().toISOString();
    const [{ sites }, { products: rawProducts }] = await Promise.all([api.sites(), api.products()]);
    const products = rawProducts.map((r) => toProduct(r, now));
    const byId = new Map(products.map((p) => [p.id, p]));
    apiSession.siteIds.clear();
    const inventory = [], locations = [], ledger: LedgerEntry[] = [], orders = [], inbound = [], transfers = [], adjustments = [], returns = [], counts = [], shipments = [], appointments = [], inspections = [];
    apiSession.orderIds.clear(); apiSession.inboundIds.clear(); apiSession.inboundLineIds.clear(); apiSession.inboundReceived.clear(); apiSession.transferIds.clear(); apiSession.adjustmentIds.clear(); apiSession.returnIds.clear(); apiSession.countIds.clear(); apiSession.shipmentIds.clear(); apiSession.appointmentIds.clear(); apiSession.inspectionIds.clear(); apiSession.locationIds.clear();
    for (const s of sites) {
      apiSession.siteIds.set(s.code, s.id);
      const [inv, loc, led, ord, inb, trf, adj, rma, cnt, shp, apt, qc] = await Promise.all([api.inventory(s.id), api.siteLocations(s.id), api.ledger(s.id, 200), api.orders(s.id), api.inbound(s.id), api.transferOrders(s.id), api.adjustments(s.id), api.rmas(s.id), api.counts(s.id), api.shipments(s.id), api.appointments(s.id), api.inspections(s.id)]);
      const wid = s.code as WarehouseId;
      const onHand = new Map<string, number>();
      for (const r of inv.inventory) onHand.set(String(r.locationId), (onHand.get(String(r.locationId)) ?? 0) + Number(r.total));
      inventory.push(...inv.inventory.map((r) => toInventory(r, wid, byId.get(String(r.productId)), now)));
      locations.push(...loc.locations.map((r) => toLocation(r, wid, onHand.get(String(r.id)) ?? 0, now)));
      apiSession.locationIds.set(s.code, loc.locations.map((r) => ({ id: String(r.id), code: String(r.code), type: String(r.type) })));
      for (const r of ord.orders) { apiSession.orderIds.set(String(r.number), String(r.id)); orders.push(toOrder(r, wid, now)); }
      for (const r of inb.inbound) {
        apiSession.inboundIds.set(String(r.number), String(r.id));
        for (const l of r.lines as Record<string, unknown>[]) { apiSession.inboundLineIds.set(`${String(r.number)}|${String(l.sku)}`, String(l.id)); apiSession.inboundReceived.set(`${String(r.number)}|${String(l.sku)}`, Number(l.received)); }
        inbound.push(toInbound(r, wid, now));
      }
      for (const r of trf.transfers) { apiSession.transferIds.set(String(r.number), String(r.id)); transfers.push(toTransfer(r, wid)); }
      for (const r of adj.adjustments) { const a = toAdjustment(r, wid); apiSession.adjustmentIds.set(a.id, String(r.id)); adjustments.push(a); }
      for (const r of rma.returns) { apiSession.returnIds.set(String(r.number), String(r.id)); returns.push(toReturn(r, wid)); }
      for (const r of cnt.counts) { apiSession.countIds.set(String(r.number), String(r.id)); counts.push(toCycleCount(r, wid)); }
      for (const r of shp.shipments) { apiSession.shipmentIds.set(String(r.number), String(r.id)); shipments.push(toShipment(r, wid)); }
      for (const r of apt.appointments) { apiSession.appointmentIds.set(String(r.number), String(r.id)); appointments.push(toAppointment(r, wid)); }
      for (const r of qc.inspections) { apiSession.inspectionIds.set(String(r.number), String(r.id)); inspections.push(toInspection(r, wid)); }
      const codeOf = new Map(inv.inventory.map((r) => [String(r.id), String(r.locationCode)]));
      ledger.push(...led.entries.map((e): LedgerEntry => ({ id: String(e.id), timestamp: new Date(String(e.createdAt)).toISOString(), warehouseId: wid, inventoryId: String(e.inventoryId), sku: String(e.sku), lot: String(e.lot ?? ""), locationCode: codeOf.get(String(e.inventoryId)) ?? "", delta: Number(e.delta), balance: Number(e.balance), reason: String(e.reason), ref: String(e.ref ?? ""), actor: "" })));
    }
    hydrate({ products, locations, inventory, ledger, orders: withShipments(orders, shipments), inbound, transfers, adjustments, returns, counts, shipments, appointments, inspections });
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
    es.addEventListener("change", () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; load().catch(() => undefined); }, 250);
    });
    return () => { if (timer) clearTimeout(timer); es.close(); };
  }, [status, load]);

  return null;
}
