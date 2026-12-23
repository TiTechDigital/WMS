"use client";

import { t as tr } from "@/lib/i18n";
import * as React from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import { toAdjustment, toAppointment, toCycleCount, toInbound, toInspection, toInventory, toLocation, toOrder, toProduct, customersFromOrders, mergeCustomers, toLpn, toPickTask, toDocument, toInvoice, toKit, toKitBuild, toRateCard, toReturn, toSerial, toShipment, toTransfer, withShipments, withProductStatus } from "@/lib/api-mappers";
import { useAuth } from "@/store/auth";
import { useWms } from "@/store/wms-store";
import { ApiError } from "@/lib/api-client";
import { copyMaps, readSnapshot, restoreMaps, saveSnapshot } from "@/lib/offline-cache";
import { mine } from "@/lib/offline-queue";
import { overlayQueued, type OverlayPayload } from "@/lib/offline-overlay";
import type { Employee, LedgerEntry, Supplier, WarehouseId } from "@/types";

/**
 * Pages that show no warehouse data: signing in, and approving a connector. Loading the whole company there (about 70 reads, twice) only makes
 * the approval wait in the same queue: on the small production server one approval was seen taking over ten seconds.
 */
export const showsNoData = (path: string | null) => path === "/login" || Boolean(path?.startsWith("/oauth/"));

/** In API mode, loads server state into the store after sign-in and whenever an action asks for a refresh. Renders nothing. */
export function ApiSync() {
  const { status, user } = useAuth();
  const idle = showsNoData(usePathname());
  const { hydrate, warehouseId, setWarehouseId } = useWms();
  const userRef = React.useRef(user);
  userRef.current = user;
  const wh = React.useRef(warehouseId);
  wh.current = warehouseId;

  // The last copy from the server (or this device) without the waiting changes, and what each receipt had already received there.
  const baseRef = React.useRef<(Parameters<typeof hydrate>[0] & OverlayPayload) | null>(null);
  const receivedBase = React.useRef<Map<string, number>>(new Map());
  /** Shows the base copy with the changes still waiting to be sent laid over it, as the server will have them once they are. */
  const show = React.useCallback((base: Parameters<typeof hydrate>[0]) => {
    baseRef.current = base as never;
    const queue = mine();
    const { payload, received } = queue.length ? overlayQueued(base as never, queue, apiSession) : { payload: base, received: new Map<string, number>() };
    apiSession.inboundReceived.clear();
    for (const [k, n] of receivedBase.current) apiSession.inboundReceived.set(k, n);
    for (const [k, n] of received) apiSession.inboundReceived.set(k, (apiSession.inboundReceived.get(k) ?? 0) + n);
    hydrate(payload as Parameters<typeof hydrate>[0]);
  }, [hydrate]);

  const loadSeq = React.useRef(0);
  const load = React.useCallback(async () => {
    const seq = ++loadSeq.current;
    const account = userRef.current;
    if (!account?.accountKey) return;
    const now = new Date().toISOString();
    // Fill fresh maps while loading and swap them in one synchronous step, so a click mid-reload never sees empty ids.
    const fresh = { siteIds: new Map<string, string>(), orderIds: new Map<string, string>(), inboundIds: new Map<string, string>(), inboundLineIds: new Map<string, string>(), inboundReceived: new Map<string, number>(), transferIds: new Map<string, string>(), adjustmentIds: new Map<string, string>(), returnIds: new Map<string, string>(), countIds: new Map<string, string>(), shipmentIds: new Map<string, string>(), appointmentIds: new Map<string, string>(), inspectionIds: new Map<string, string>(), invoiceIds: new Map<string, string>(), documentIds: new Map<string, string>(), lpnIds: new Map<string, string>(), taskIds: new Map<string, string>(), orderLineIds: new Map<string, string>(), taskLines: new Map<string, string>(), locationIds: new Map<string, { id: string; code: string; type: string }[]>() };
    // One request carries every list the screens need; a list the signed-in role may not read comes back as null.
    const { responses } = await api.sync(account.accountKey).catch((error: unknown) => {
      if (error instanceof ApiError && error.status === 401 && userRef.current?.accountKey === account.accountKey) {
        window.dispatchEvent(new Event("wms:session-expired"));
      }
      throw error;
    });
    const pick = <T,>(path: string, fallback: T): T => (responses[path] ?? fallback) as T;
    const { sites } = pick<{ sites: { id: string; code: string; name?: string }[] }>("/sites", { sites: [] });
    const { products: rawProducts } = pick<{ products: Record<string, unknown>[] }>("/products", { products: [] });
    const kitList = pick<{ kits: Record<string, unknown>[] }>("/kits", { kits: [] });
    const rulesRes = pick<{ rules: Record<string, unknown> | null }>("/rules", { rules: null });
    const sup = pick<{ records: Record<string, unknown>[] }>("/master/supplier", { records: [] });
    const cus = pick<{ records: Record<string, unknown>[] }>("/master/customer", { records: [] });
    const emp = pick<{ records: Record<string, unknown>[] }>("/master/employee", { records: [] });
    const cardRes = pick<{ rateCard: Record<string, number> } | null>("/billing/rate-card", null);
    const invRes = pick<{ invoices: Record<string, unknown>[] }>("/invoices", { invoices: [] });
    const products = rawProducts.map((r) => toProduct(r, now));
    const byId = new Map(products.map((p) => [p.id, p]));
    const inventory = [], locations = [], ledger: LedgerEntry[] = [], orders = [], inbound = [], transfers = [], adjustments = [], returns = [], counts = [], shipments = [], appointments = [], inspections = [], serials = [], kitBuilds = [], documents = [], lpns = [], pickTasks = [];
    for (const s of sites) {
      fresh.siteIds.set(s.code, s.id);
      const at = <T,>(p: string, fallback: T): T => pick<T>(`/sites/${s.id}/${p}`, fallback);
      const inv = at<{ inventory: Record<string, unknown>[] }>("inventory", { inventory: [] });
      const loc = at<{ locations: Record<string, unknown>[] }>("locations", { locations: [] });
      const led = at<{ entries: Record<string, unknown>[] }>("ledger?limit=200", { entries: [] });
      const ord = at<{ orders: Record<string, unknown>[] }>("orders", { orders: [] });
      const inb = at<{ inbound: Record<string, unknown>[] }>("inbound", { inbound: [] });
      const trf = at<{ transfers: Record<string, unknown>[] }>("transfer-orders", { transfers: [] });
      const adj = at<{ adjustments: Record<string, unknown>[] }>("adjustments", { adjustments: [] });
      const rma = at<{ returns: Record<string, unknown>[] }>("rma", { returns: [] });
      const cnt = at<{ counts: Record<string, unknown>[] }>("counts", { counts: [] });
      const shp = at<{ shipments: Record<string, unknown>[] }>("shipments", { shipments: [] });
      const apt = at<{ appointments: Record<string, unknown>[] }>("dock-appointments", { appointments: [] });
      const qc = at<{ inspections: Record<string, unknown>[] }>("inspections", { inspections: [] });
      const srl = at<{ serials: Record<string, unknown>[] }>("serials", { serials: [] });
      const kb = at<{ builds: Record<string, unknown>[] }>("kit-builds", { builds: [] });
      const docs = at<{ documents: Record<string, unknown>[] }>("documents", { documents: [] });
      const lp = at<{ lpns: Record<string, unknown>[] }>("lpns", { lpns: [] });
      const pt = at<{ tasks: Record<string, unknown>[] }>("pick-tasks", { tasks: [] });
      const wid = s.code as WarehouseId;
      const onHand = new Map<string, number>();
      for (const r of inv.inventory) onHand.set(String(r.locationId), (onHand.get(String(r.locationId)) ?? 0) + Number(r.total));
      inventory.push(...withProductStatus(inv.inventory.map((r) => toInventory(r, wid, byId.get(String(r.productId)), now)), byId));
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
    if (seq !== loadSeq.current || account.accountKey !== userRef.current?.accountKey) return; // a newer reload started meanwhile; its answer is fresher than this one
    for (const k of Object.keys(fresh) as (keyof typeof fresh)[]) { const t = apiSession[k] as Map<unknown, unknown>; t.clear(); for (const [a, b] of fresh[k] as Map<unknown, unknown>) t.set(a, b); }
    const payload = { warehouses: sites.map((s) => ({ id: s.code as WarehouseId, name: s.name || s.code, city: "" })), products, locations, inventory, ledger, orders: withShipments(orders, shipments), inbound, transfers, adjustments, returns, counts, shipments, appointments, inspections, serials, kits: kitList.kits.map(toKit), kitBuilds, documents, lpns, pickTasks, invoices, rateCard: cardRes ? toRateCard(cardRes.rateCard) : undefined, customers: mergeCustomers(cus.records, customersFromOrders(orders)), suppliers: sup.records as unknown as Supplier[], employees: emp.records as unknown as Employee[], rules: rulesRes.rules };
    receivedBase.current = new Map(fresh.inboundReceived);
    show(payload);
    if (sites.length && !sites.some((s) => s.code === wh.current)) setWarehouseId(sites[0].code as WarehouseId);
    apiSession.hydrated = true; apiSession.snapshotAt = null;
    // Cache this response for the same verified account.
    void saveSnapshot({ v: 2, savedAt: new Date().toISOString(), user: { ...account, accountKey: account.accountKey }, warehouseId: wh.current, payload, maps: copyMaps(fresh as never) });
  }, [show, setWarehouseId]);

  React.useEffect(() => {
    if (!API_MODE) return;
    apiSession.refresh = load;
    apiSession.reapply = () => { if (baseRef.current) show(baseRef.current); };
    if (status !== "authed" || idle || user?.portalCustomer || !user?.accountKey) return;
    // Start from this device's copy while the server answers (or without it, when there is no connection).
    void readSnapshot(user.accountKey).then((snap) => {
      if (!snap || apiSession.hydrated || !snap.user.accountKey || snap.user.accountKey !== userRef.current?.accountKey) return;
      restoreMaps(apiSession as unknown as Record<string, unknown>, snap.maps);
      receivedBase.current = new Map(apiSession.inboundReceived);
      show(snap.payload as Parameters<typeof hydrate>[0]);
      apiSession.hydrated = true; apiSession.snapshotAt = snap.savedAt;
    });
    // Quiet when the copy is on screen and the network is simply away.
    load().catch((e: Error) => { if (!apiSession.hydrated || navigator.onLine) toast.error(tr("Could not load data from the server"), { description: e.message }); });
    const back = () => { load().catch(() => undefined); };
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [status, idle, user?.portalCustomer, user?.accountKey, load, hydrate, show]);

  // Live updates: the server says "something changed", we reload through the normal API (so permissions still apply).
  React.useEffect(() => {
    if (!API_MODE || status !== "authed" || idle || user?.portalCustomer || typeof EventSource === "undefined") return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const es = new EventSource("/api/events", { withCredentials: true });
    // (Re)connecting may have missed changes, so catch up once the stream is open.
    es.addEventListener("open", () => { load().catch(() => undefined); });
    es.addEventListener("change", () => {
      if (timer) return;
      timer = setTimeout(() => { timer = null; load().catch(() => undefined); }, 250);
    });
    return () => { if (timer) clearTimeout(timer); es.close(); };
  }, [status, idle, user?.portalCustomer, user?.accountKey, load]);

  return null;
}
