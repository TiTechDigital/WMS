"use client";

/**
 * Client-side application store.
 *
 * Holds the working copy of the mock dataset and exposes domain actions (receive, pick,
 * approve, transfer …). Pages never mutate data directly — they call these actions — so
 * swapping this provider for API-backed hooks (React Query / server actions) later is a
 * contained change. See `src/services/README.md`.
 */
import { t as tr } from "@/lib/i18n";
import * as React from "react";
import { getSeed } from "@/data";
import { REFERENCE_NOW, WAREHOUSES, type WarehouseId } from "@/lib/constants";
import { stockStatus } from "@/data/warehouse";
import type {
  DockAppointment,
  SerialUnit,
  StoredDocument,
  LedgerEntry,
  Invoice,
  RateCard,
  Inspection,
  Kit,
  KitBuild,
  Shipment,
  ShipmentCarton,
  ActivityEvent,
  AppNotification,
  Customer,
  CycleCount,
  HoldStatus,
  Lpn,
  WmsRules,
  Employee,
  InboundShipment,
  InventoryRecord,
  Location,
  LocationStatus,
  Order,
  OrderStatus,
  PickTask,
  Priority,
  Product,
  ReturnDisposition,
  ReturnOrder,
  StockAdjustment,
  StockTransfer,
  Supplier,
} from "@/types";
import { INBOUND_STAGES, ORDER_STAGES } from "@/types";
import { CURRENT_USER } from "@/lib/session";
import { can, requiredRole, type Permission } from "@/lib/domain/permissions";
import { toast } from "sonner";
import { countSummary, isCountComplete, lineValueImpact, lineVariance } from "@/lib/domain/cycle-count";
import { CATEGORIES } from "@/types";
import { trackingNumber } from "@/lib/domain/shipping";
import { holdFor, judge, samplingPlan } from "@/lib/domain/quality";
import { seedAppointments, validateAppointment, type CrossDockMatch } from "@/lib/domain/dock";
import { DEFAULT_RATE_CARD, billableOrders, buildInvoice, validateRateCard } from "@/lib/domain/billing";
import { safeFileName, validateDocument } from "@/lib/domain/documents";
import { diffInventory, toEntries } from "@/lib/domain/ledger";
import { API_MODE, api, apiSession, CONNECTED_ACTIONS, runServer } from "@/lib/api-session";
import { packReason } from "@/lib/api-mappers";
import { zonesFor } from "@/lib/domain/zones";
import { planBuild, seedKits } from "@/lib/domain/kitting";
import { isReceiptComplete, refundValue, stockMovements } from "@/lib/domain/returns";
import { allocateOrder, applyReservations, consumeReservations } from "@/lib/domain/allocation";
import { canMoveLpn, lpnsForReceipt, mergeLpns as mergeLpnList, nextLpnNumber, reconcileLpns, splitLpn as splitLpnLine } from "@/lib/domain/lpn";
import { isExpired } from "@/lib/domain/expiry";
import { DEFAULT_RULES, validateRules } from "@/lib/domain/rules";
import { backorderChild } from "@/lib/domain/planning";
import { optimizePath } from "@/lib/domain/path";
import { canTransition, parseSerials, serialCapacity } from "@/lib/domain/serials";

export { CURRENT_USER };


/** Permission required for each mutating action. Read-only helpers (log, notifications) are not listed. */
const ACTION_PERMISSION: Record<string, Permission> = {
  upsertProduct: "catalog.edit",
  upsertSupplier: "catalog.edit",
  upsertCustomer: "catalog.edit",
  upsertEmployee: "catalog.edit",
  setEmployeeStatus: "catalog.edit",
  setLocationStatus: "location.block",
  advanceInbound: "inbound.receive",
  updateInboundLine: "inbound.receive",
  createInbound: "inbound.receive",
  advanceOrder: "order.release",
  setOrderStatus: "order.release",
  setOrderPriority: "order.release",
  createOrder: "order.release",
  assignTask: "order.release",
  claimTask: "pick.execute",
  setTaskStatus: "pick.execute",
  confirmPick: "pick.execute",
  createTransfer: "transfer.create",
  moveStock: "transfer.create",
  setTransferStatus: "transfer.create",
  createAdjustment: "inventory.adjust",
  reviewAdjustment: "adjustment.approve",
  createCycleCount: "count.manage",
  cancelCycleCount: "count.manage",
  startCycleCount: "inventory.adjust",
  recordCount: "inventory.adjust",
  submitCycleCount: "inventory.adjust",
  approveCycleCount: "count.approve",
  requestRecount: "count.approve",
  createReturn: "returns.process",
  reviewReturn: "returns.process",
  receiveReturn: "returns.process",
  setInventoryHold: "stock.hold",
  quarantineExpired: "stock.hold",
  moveLpn: "lpn.manage",
  generateLpns: "lpn.manage",
  splitLpn: "lpn.manage",
  mergeLpns: "lpn.manage",
  setRules: "rules.edit",
  createBackorderOrder: "plan.release",
  createShipment: "ship.label",
  voidShipment: "ship.label",
  scheduleAppointment: "dock.manage",
  setAppointmentStatus: "dock.manage",
  assignCrossDock: "dock.manage",
  createInspection: "qc.inspect",
  recordInspection: "qc.inspect",
  buildKit: "kit.build",
  generateInvoice: "billing.manage",
  setInvoiceStatus: "billing.manage",
  setRateCard: "billing.manage",
  importProducts: "catalog.edit",
  modifyOrderLines: "order.release",
  recallLot: "stock.hold",
  registerSerials: "lpn.manage",
  setSerialStatus: "lpn.manage",
  addDocument: "doc.upload",
  deleteDocument: "doc.delete",
};

/**
 * Wrap every mutating action so it refuses to run when the signed-in role lacks the permission.
 * Screens also hide or disable controls, but this is the check that cannot be bypassed from the UI.
 */
function withPermissions<A extends Record<string, (...args: never[]) => unknown>>(actions: A): A {
  const out = {} as Record<string, unknown>;
  for (const [name, fn] of Object.entries(actions)) {
    const perm = ACTION_PERMISSION[name];
    if (API_MODE && perm && !CONNECTED_ACTIONS.has(name)) {
      out[name] = () => {
        toast.error(tr("Not connected to the server yet"), { description: tr("{v0} still runs on demo data only, so it is disabled while connected to the backend.", { v0: name.replace(/([A-Z])/g, " $1").toLowerCase() }) });
        return undefined;
      };
      continue;
    }
    out[name] = perm
      ? (...args: never[]) => {
          if (!can(CURRENT_USER.role, perm)) {
            toast.error(tr("Not permitted"), { description: tr("{v0} needs the {v1} role or higher.", { v0: name.replace(/([A-Z])/g, " $1").toLowerCase(), v1: requiredRole(perm) }) });
            return undefined;
          }
          return (fn as (...a: never[]) => unknown)(...args);
        }
      : fn;
  }
  return out as A;
}

type Ctx = ReturnType<typeof useStoreValue>;
const StoreContext = React.createContext<Ctx | null>(null);

let idCounter = 1;
const uid = (p: string) => `${p}_${Date.now().toString(36)}${(idCounter++).toString(36)}`;
/** Monotonic clock for new events: starts at the dataset's reference time and moves forward with real time. */
const bootReal = typeof performance !== "undefined" ? Date.now() : 0;
const nowIso = () => new Date(REFERENCE_NOW.getTime() + Math.max(0, Date.now() - bootReal)).toISOString();

function useStoreValue() {
  const seed = React.useMemo(() => getSeed(), []);
  const [warehouseId, setWarehouseId] = React.useState<WarehouseId>("WH-ATL");
  /** The demo has three fixed sites; connected to a server it is whatever sites this company really has. */
  const [warehouses, setWarehouses] = React.useState<readonly { id: WarehouseId; name: string; city: string }[]>(WAREHOUSES);
  const [products, setProducts] = React.useState<Product[]>(seed.products);
  const [suppliers, setSuppliers] = React.useState<Supplier[]>(API_MODE ? [] : seed.suppliers);
  const [customers, setCustomers] = React.useState<Customer[]>(API_MODE ? [] : seed.customers);
  const [employees, setEmployees] = React.useState<Employee[]>(API_MODE ? [] : seed.employees);
  const [locations, setLocations] = React.useState<Location[]>(seed.locations);
  const [inventory, setInventory] = React.useState<InventoryRecord[]>(seed.inventory);
  const [inbound, setInbound] = React.useState<InboundShipment[]>(seed.inbound);
  const [orders, setOrders] = React.useState<Order[]>(seed.orders);
  const [pickTasks, setPickTasks] = React.useState<PickTask[]>(API_MODE ? [] : seed.pickTasks);
  const [transfers, setTransfers] = React.useState<StockTransfer[]>(seed.transfers);
  const [adjustments, setAdjustments] = React.useState<StockAdjustment[]>(seed.adjustments);
  const [cycleCounts, setCycleCounts] = React.useState<CycleCount[]>(seed.cycleCounts);
  const [returns, setReturns] = React.useState<ReturnOrder[]>(seed.returns);
  const [shipments, setShipments] = React.useState<Shipment[]>([]);
  const [appointments, setAppointments] = React.useState<DockAppointment[]>(() =>
    seedAppointments(seed.inbound, Object.fromEntries(WAREHOUSES.map((w) => [w.id, seed.locations.filter((l) => l.warehouseId === w.id && l.type === "dock").map((l) => l.code)])))
  );
  const [serials, setSerials] = React.useState<SerialUnit[]>([]);
  const [documents, setDocuments] = React.useState<StoredDocument[]>([]);
  const [ledger, setLedger] = React.useState<LedgerEntry[]>([]);
  const [invoices, setInvoices] = React.useState<Invoice[]>([]);
  const [rateCard, setRateCardState] = React.useState<RateCard>(DEFAULT_RATE_CARD);
  const [inspections, setInspections] = React.useState<Inspection[]>([]);
  const [kits, setKits] = React.useState<Kit[]>(() => (API_MODE ? [] : seedKits(seed.products, seed.inventory)));
  const [kitBuilds, setKitBuilds] = React.useState<KitBuild[]>([]);
  const [lpns, setLpns] = React.useState<Lpn[]>(seed.lpns);
  const [rules, setRulesState] = React.useState<WmsRules>(DEFAULT_RULES);
  const [activity, setActivity] = React.useState<ActivityEvent[]>(seed.activity);
  const [notifications, setNotifications] = React.useState<AppNotification[]>(seed.notifications);

  const warehouse = warehouses.find((w) => w.id === warehouseId) ?? warehouses[0] ?? { id: warehouseId, name: warehouseId, city: "" };

  // LPN totals can never exceed stock on hand: when stock drops, trim the newest LPNs.
  React.useEffect(() => {
    setLpns((prev) => {
      const next = reconcileLpns(prev, inventory);
      return next === prev ? prev : next;
    });
  }, [inventory]);

  const log = React.useCallback(
    (e: Omit<ActivityEvent, "id" | "timestamp" | "warehouseId" | "actor" | "actorRole" | "source"> & Partial<Pick<ActivityEvent, "actor" | "actorRole" | "source">>) => {
      setActivity((prev) => [
        { id: uid("evt"), timestamp: nowIso(), warehouseId, actor: CURRENT_USER.name, actorRole: CURRENT_USER.role, source: "Web", ...e },
        ...prev,
      ]);
    },
    [warehouseId]
  );

  /** Adjust on-hand at a location and recompute product-level stock status for the site. */
  const applyStockDelta = React.useCallback(
    (wh: WarehouseId, productId: string, delta: number, locationCode?: string, lot?: string) => {
      setInventory((prev) => {
        const product = products.find((p) => p.id === productId);
        let next = prev.map((r) => r);
        let idx = next.findIndex((r) => r.warehouseId === wh && r.productId === productId && (!locationCode || r.locationCode === locationCode));
        if (idx === -1) {
          if (!product) return prev;
          const loc = locations.find((l) => l.warehouseId === wh && l.code === locationCode);
          const rec: InventoryRecord = {
            id: uid("inv"),
            warehouseId: wh,
            productId,
            sku: product.sku,
            productName: product.name,
            category: product.category,
            locationId: loc?.id ?? "",
            locationCode: locationCode ?? `${wh.slice(3)}-R-STG-01`,
            lot: lot ?? `L2645-${Math.floor(1000 + Math.random() * 8999)}`,
            available: 0,
            reserved: 0,
            total: 0,
            status: "out_of_stock",
            updatedAt: nowIso(),
          };
          next = [...next, rec];
          idx = next.length - 1;
        }
        const r = next[idx];
        const total = Math.max(0, r.total + delta);
        next[idx] = { ...r, total, available: Math.max(0, total - r.reserved), updatedAt: nowIso() };
        if (product) {
          const scale = wh === "WH-ATL" ? 1 : wh === "WH-DAL" ? 0.55 : 0.42;
          const sum = next.filter((x) => x.warehouseId === wh && x.productId === productId).reduce((s, x) => s + x.total, 0);
          const st = stockStatus(sum, Math.round(product.minStock * scale), Math.round(product.maxStock * scale));
          next = next.map((x) => (x.warehouseId === wh && x.productId === productId ? { ...x, status: st } : x));
        }
        return next;
      });
      if (locationCode) {
        setLocations((prev) => prev.map((l) => (l.warehouseId === wh && l.code === locationCode ? { ...l, occupied: Math.max(0, l.occupied + delta) } : l)));
      }
    },
    [products, locations]
  );

  /* ───────── Catalog ───────── */
  const upsertProduct = React.useCallback(
    (p: Product) => {
      if (API_MODE) {
        const core = { name: p.name, barcode: p.barcode || null, uom: p.uom, unitsPerCase: p.unitsPerCase, weightKg: p.weightKg, unitCost: p.unitCost, unitPrice: p.unitPrice, minStock: p.minStock, maxStock: p.maxStock, status: p.status, lengthCm: p.dimensions.length, widthCm: p.dimensions.width, heightCm: p.dimensions.height, storage: p.storage };
        const known = products.some((x) => x.id === p.id);
        void runServer(known ? "Product saved" : "Product created", () => known ? api.saveProduct(p.id, core) : api.createProduct({ ...core, sku: p.sku, barcode: /^\d{8,14}$/.test(p.barcode) ? p.barcode : undefined }));
        return;
      }
      setProducts((prev) => {
        const exists = prev.some((x) => x.id === p.id);
        return exists ? prev.map((x) => (x.id === p.id ? p : x)) : [p, ...prev];
      });
      setInventory((prev) => prev.map((r) => (r.productId === p.id ? { ...r, sku: p.sku, productName: p.name, category: p.category } : r)));
      log({ module: "Products", action: products.some((x) => x.id === p.id) ? "Product updated" : "Product created", entity: p.sku, details: p.name, severity: "info" });
    },
    [log, products]
  );

  const upsertSupplier = React.useCallback(
    (s: Supplier) => {
      if (API_MODE) { void runServer(tr("Supplier saved"), () => api.saveMaster("supplier", s.id, s)); return; }
      setSuppliers((prev) => (prev.some((x) => x.id === s.id) ? prev.map((x) => (x.id === s.id ? s : x)) : [s, ...prev]));
      log({ module: "System", action: "Supplier saved", entity: s.code, details: s.name, severity: "info" });
    },
    [log]
  );
  const upsertCustomer = React.useCallback(
    (c: Customer) => {
      if (API_MODE) { void runServer(tr("Customer saved"), () => api.saveMaster("customer", c.id, c)); return; }
      setCustomers((prev) => (prev.some((x) => x.id === c.id) ? prev.map((x) => (x.id === c.id ? c : x)) : [c, ...prev]));
      log({ module: "System", action: "Customer saved", entity: c.code, details: c.name, severity: "info" });
    },
    [log]
  );

  /* ───────── Locations ───────── */
  const setLocationStatus = React.useCallback(
    (id: string, status: LocationStatus) => {
      if (API_MODE) {
        const loc = locations.find((l) => l.id === id);
        const sid = loc && apiSession.siteIds.get(loc.warehouseId);
        if (sid) void runServer(tr("Location set to {status}", { status }), () => api.locationStatus(sid, id, status));
        return;
      }
      setLocations((prev) => prev.map((l) => (l.id === id ? { ...l, status } : l)));
      const loc = locations.find((l) => l.id === id);
      log({ module: "Locations", action: `Location ${status === "active" ? "activated" : status}`, entity: loc?.code ?? id, details: tr("Status set to {status}", { status }), severity: status === "active" ? "info" : "warning" });
    },
    [locations, log]
  );

  /* ───────── Inbound ───────── */
  const advanceInbound = React.useCallback(
    (id: string) => {
      const s = inbound.find((x) => x.id === id);
      if (!s) return;
      const i = INBOUND_STAGES.indexOf(s.status);
      if (i < 0 || i >= INBOUND_STAGES.length - 1) return;
      const nextStatus = INBOUND_STAGES[i + 1];
      if (API_MODE && nextStatus === "completed") {
        const sid = apiSession.siteIds.get(s.warehouseId), iid = apiSession.inboundIds.get(id);
        const places = apiSession.locationIds.get(s.warehouseId) ?? [];
        const lines = s.lines.map((l) => {
          const good = Math.max(0, l.received - l.damaged);
          const there = inventory.find((r) => r.warehouseId === s.warehouseId && r.productId === l.productId);
          const loc = places.find((x) => x.id === there?.locationId) ?? places.find((x) => x.type === "staging" || x.type === "dock") ?? places[0];
          return { lineId: apiSession.inboundLineIds.get(`${id}|${l.sku}`), locationId: loc?.id, quantity: good - (apiSession.inboundReceived.get(`${id}|${l.sku}`) ?? 0), lot: l.lot ?? there?.lot ?? "" };
        }).filter((l) => l.quantity > 0);
        if (!sid || !iid || !lines.length || lines.some((l) => !l.lineId || !l.locationId)) { toast.error(tr("Nothing new to receive"), { description: tr("Enter received quantities that are higher than what is already booked in.") }); return; }
        void runServer(tr("{id} received", { id }), () => api.receive(sid, iid, lines as { lineId: string; locationId: string; quantity: number; lot: string }[]));
        return;
      }
      const patch: Partial<InboundShipment> = { status: nextStatus };
      if (nextStatus === "arrived") {
        patch.arrivedAt = nowIso();
        patch.dock = s.dock ?? `DOCK-0${1 + (id.charCodeAt(id.length - 1) % 6)}`;
      }
      if (nextStatus === "quality_check") patch.lines = s.lines.map((l) => ({ ...l, received: l.received || l.expected }));
      if (nextStatus === "completed") {
        patch.completedAt = nowIso();
        let lpnSeq = nextLpnNumber(lpns);
        const created: Lpn[] = [];
        s.lines.forEach((l) => {
          const target = inventory.find((r) => r.warehouseId === s.warehouseId && r.productId === l.productId);
          const good = Math.max(0, l.received - l.damaged);
          const lot = target?.lot ?? `L26${String(1 + (lpnSeq % 9)).padStart(2, "0")}-${1000 + (lpnSeq % 8999)}`;
          applyStockDelta(s.warehouseId, l.productId, good, target?.locationCode, lot);
          const loc = locations.find((x) => x.warehouseId === s.warehouseId && x.code === target?.locationCode);
          if (good > 0 && target && loc && ["pallet", "bulk", "cold"].includes(loc.type)) {
            const made = lpnsForReceipt({ warehouseId: s.warehouseId, locationCode: target.locationCode, productId: l.productId, sku: l.sku, productName: l.productName, lot, expiresAt: target.expiresAt, createdAt: nowIso() }, good, products.find((p) => p.id === l.productId), lpnSeq);
            lpnSeq += made.length;
            created.push(...made);
          }
        });
        if (created.length) setLpns((prev) => [...prev, ...created]);
      }
      setInbound((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
      log({ module: "Inbound", action: `ASN moved to ${nextStatus.replace("_", " ")}`, entity: id, details: `${s.poNumber} · ${s.supplierName}`, severity: nextStatus === "completed" ? "success" : "info" });
      return nextStatus;
    },
    [inbound, inventory, lpns, locations, products, applyStockDelta, log]
  );

  const updateInboundLine = React.useCallback((id: string, sku: string, received: number, damaged: number) => {
    setInbound((prev) =>
      prev.map((s) =>
        s.id === id
          ? { ...s, status: s.status === "arrived" ? "receiving" : s.status, lines: s.lines.map((l) => (l.sku === sku ? { ...l, received, damaged } : l)) }
          : s
      )
    );
  }, []);

  const createInbound = React.useCallback(
    (s: InboundShipment) => {
      if (API_MODE) {
        const sid = apiSession.siteIds.get(s.warehouseId);
        if (!sid) return;
        void runServer(tr("ASN {v0} created", { v0: s.id }), () => api.createInbound(sid, { number: s.id, poNumber: s.poNumber, supplier: s.supplierName, expectedAt: s.expectedAt, lines: s.lines.map((l) => ({ productId: l.productId, quantity: l.expected })) }));
        return;
      }
      setInbound((prev) => [...prev, s].sort((a, b) => a.expectedAt.localeCompare(b.expectedAt)));
      log({ module: "Inbound", action: "ASN created", entity: s.id, details: `${s.poNumber} · ${s.supplierName}`, severity: "info" });
    },
    [log]
  );

  /* ───────── Orders / Outbound ───────── */
  const setOrderStatus = React.useCallback(
    (id: string, status: OrderStatus) => {
      const current = orders.find((x) => x.id === id);
      if (API_MODE) {
        const sid = current && apiSession.siteIds.get(current.warehouseId), oid = apiSession.orderIds.get(id);
        if (!sid || !oid) return;
        if (status !== "cancelled") { toast.info(tr("Use the next-step button"), { description: tr("The server moves orders one step at a time: allocate, pick, ship.") }); return; }
        void runServer(tr("{id} cancelled", { id }), () => api.orderAction(sid, oid, "cancel"));
        return;
      }
      if (current?.reservations?.length) {
        if (status === "shipped") setInventory((prev) => consumeReservations(prev, current.reservations!));
        else if (status === "cancelled" || status === "on_hold") setInventory((prev) => applyReservations(prev, current.reservations!, -1));
        if (status === "shipped" || status === "cancelled" || status === "on_hold") setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, reservations: undefined } : o)));
      }
      setOrders((prev) =>
        prev.map((o) => {
          if (o.id !== id) return o;
          const picked = ["packing", "ready_to_ship", "shipped", "delivered"].includes(status);
          const packed = ["ready_to_ship", "shipped", "delivered"].includes(status);
          return {
            ...o,
            status,
            lines: o.lines.map((l) => ({ ...l, picked: picked ? l.quantity : l.picked, packed: packed ? l.quantity : l.packed })),
            shippedAt: status === "shipped" ? nowIso() : o.shippedAt,
            trackingNumber: packed && !o.trackingNumber ? `1Z${Math.floor(100000 + Math.random() * 899999)}A${Math.floor(10000000 + Math.random() * 89999999)}` : o.trackingNumber,
          };
        })
      );
      if (status === "picking") setPickTasks((prev) => prev.map((t) => (t.orderId === id && t.status === "queued" ? { ...t, status: "in_progress", startedAt: nowIso() } : t)));
      if (["packing", "ready_to_ship", "shipped"].includes(status))
        setPickTasks((prev) => prev.map((t) => (t.orderId === id ? { ...t, status: "completed", lines: t.lines.map((l) => ({ ...l, picked: l.quantity })) } : t)));
      log({ module: "Outbound", action: `Order ${status.replace(/_/g, " ")}`, entity: id, details: tr("Status changed to {v0}", { v0: status.replace(/_/g, " ") }), severity: status === "shipped" ? "success" : status === "cancelled" ? "warning" : "info" });
    },
    [log, orders]
  );

  const advanceOrder = React.useCallback(
    (id: string) => {
      const o = orders.find((x) => x.id === id);
      if (!o) return;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(o.warehouseId), oid = apiSession.orderIds.get(id);
        const action = o.status === "new" ? "allocate" : o.status === "allocated" ? "pick" : o.status === "ready_to_ship" ? "ship" : null;
        if (!sid || !oid || !action) return;
        void runServer(`${id}: ${action === "allocate" ? "allocated" : action === "pick" ? "picked" : "shipped"}`, () => api.orderAction(sid, oid, action));
        return;
      }
      const i = (ORDER_STAGES as readonly string[]).indexOf(o.status);
      if (o.status === "on_hold") return setOrderStatus(id, "new"), "new" as OrderStatus;
      if (i < 0 || i >= ORDER_STAGES.length - 1) return;
      const next = ORDER_STAGES[i + 1];
      let lines = o.lines;
      if (next === "allocated") {
        const alloc = allocateOrder(o, inventory, locations, rules.allocation, new Date(nowIso()));
        if (alloc.nothing || alloc.blocked) {
          setOrders((prev) => prev.map((x) => (x.id === id ? { ...x, status: "on_hold", backorder: alloc.lines.filter((l) => l.short > 0).map((l) => ({ productId: l.productId, sku: l.sku, quantity: l.short })), notes: alloc.blocked ? "Held: partial shipments are off and stock is short." : "Held: no sellable stock available." } : x)));
          log({ module: "Outbound", action: "Order held: insufficient stock", entity: id, details: alloc.lines.filter((l) => l.short > 0).map((l) => `${l.sku} short ${l.short}`).join(", "), severity: "warning" });
          return "on_hold" as OrderStatus;
        }
        const byProduct = new Map(o.lines.map((l) => [l.productId, l]));
        lines = alloc.reservations.map((r) => {
          const src = byProduct.get(r.productId)!;
          return { ...src, quantity: r.quantity, picked: 0, packed: 0, locationCode: r.locationCode, lot: r.lot };
        });
        setInventory((prev) => applyReservations(prev, alloc.reservations, 1));
        const back = alloc.lines.filter((l) => l.short > 0).map((l) => ({ productId: l.productId, sku: l.sku, quantity: l.short }));
        setOrders((prev) => prev.map((x) => (x.id === id ? { ...x, lines, reservations: alloc.reservations, backorder: back.length ? back : undefined } : x)));
        if (back.length) log({ module: "Outbound", action: "Partial allocation, backorder created", entity: id, details: back.map((b) => `${b.sku} short ${b.quantity}`).join(", "), severity: "warning" });
      }
      if (next === "allocated" && !pickTasks.some((t) => t.orderId === id)) {
        setPickTasks((prev) => [
          {
            id: `PK-${77000 + Math.floor(Math.random() * 999)}`,
            warehouseId: o.warehouseId,
            orderId: o.id,
            customerName: o.customerName,
            type: lines.length > 4 ? "batch" : "single",
            zone: lines[0]?.locationCode.split("-")[1] ?? "A",
            priority: o.priority,
            status: "queued",
            createdAt: nowIso(),
            dueAt: o.requestedShipAt,
            lines: optimizePath(lines).map((l) => ({ sku: l.sku, productName: l.productName, locationCode: l.locationCode, quantity: l.quantity, picked: 0, uom: products.find((p) => p.id === l.productId)?.uom ?? "EA" })),
          },
          ...prev,
        ]);
      }
      setOrderStatus(id, next);
      return next;
    },
    [orders, pickTasks, products, inventory, locations, rules, log, setOrderStatus]
  );

  const setOrderPriority = React.useCallback(
    (id: string, priority: Priority) => {
      if (API_MODE) {
        const o = orders.find((x) => x.id === id);
        const sid = o && apiSession.siteIds.get(o.warehouseId), oid = apiSession.orderIds.get(id);
        if (sid && oid) void runServer(tr("Priority set to {priority}", { priority }), () => api.setOrderPriority(sid, oid, priority));
        return;
      }
      setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, priority } : o)));
      setPickTasks((prev) => prev.map((t) => (t.orderId === id ? { ...t, priority } : t)));
      log({ module: "Outbound", action: "Priority changed", entity: id, details: tr("Priority set to {priority}", { priority }), severity: "info" });
    },
    [orders, log]
  );

  const createOrder = React.useCallback(
    (o: Order) => {
      if (API_MODE) {
        const sid = apiSession.siteIds.get(o.warehouseId);
        if (!sid) return;
        void runServer(tr("Order {v0} created", { v0: o.id }), () => api.createOrder(sid, { number: o.id, customer: o.customerName, lines: o.lines.filter((l) => l.quantity > 0).map((l) => ({ productId: l.productId, quantity: l.quantity })) }));
        return;
      }
      setOrders((prev) => [o, ...prev]);
      log({ module: "Outbound", action: "Order created", entity: o.id, details: tr("{v0} · {v1} lines", { v0: o.customerName, v1: o.lines.length }), severity: "info" });
    },
    [log]
  );

  /* ───────── Picking ───────── */
  const assignTask = React.useCallback(
    (taskId: string, employee: Employee) => {
      if (API_MODE) {
        const t = pickTasks.find((x) => x.id === taskId);
        const sid = t && apiSession.siteIds.get(t.warehouseId), tid = apiSession.taskIds.get(taskId);
        if (sid && tid) void runServer(tr("{taskId} assigned to {v0}", { taskId, v0: employee.name }), () => api.assignPickTask(sid, tid, { key: employee.id, name: employee.name }));
        return;
      }
      setPickTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, assigneeId: employee.id, assigneeName: employee.name } : t)));
      log({ module: "Picking", action: "Task assigned", entity: taskId, details: tr("Assigned to {v0}", { v0: employee.name }), severity: "info" });
    },
    [log, pickTasks]
  );

  /** A picker takes an open task for themselves. Returns an error text when someone else has it. */
  const claimTask = React.useCallback(
    (taskId: string, employee: Employee): string | undefined => {
      const t = pickTasks.find((x) => x.id === taskId);
      if (!t) return tr("That task no longer exists.");
      if (t.assigneeId === employee.id) return undefined;
      if (t.assigneeId) return tr("Someone else has this task.");
      if (API_MODE) {
        const sid = apiSession.siteIds.get(t.warehouseId), tid = apiSession.taskIds.get(taskId);
        if (sid && tid) void runServer(tr("{taskId} assigned to {v0}", { taskId, v0: employee.name }), () => api.claimPickTask(sid, tid, { key: employee.id, name: employee.name }));
        return undefined;
      }
      setPickTasks((prev) => prev.map((x) => (x.id === taskId ? { ...x, assigneeId: employee.id, assigneeName: employee.name } : x)));
      log({ module: "Picking", action: "Task claimed", entity: taskId, details: tr("Taken by {v0}", { v0: employee.name }), severity: "info" });
      return undefined;
    },
    [log, pickTasks]
  );

  const setTaskStatus = React.useCallback(
    (taskId: string, status: PickTask["status"]) => {
      const task = pickTasks.find((t) => t.id === taskId);
      if (API_MODE) {
        const sid = task && apiSession.siteIds.get(task.warehouseId), tid = apiSession.taskIds.get(taskId);
        if (sid && tid && (status === "in_progress" || status === "paused")) void runServer(status === "paused" ? "Task paused" : "Task started", () => api.pickTaskStatus(sid, tid, status));
        return;
      }
      setPickTasks((prev) =>
        prev.map((t) => (t.id === taskId ? { ...t, status, startedAt: t.startedAt ?? (status === "in_progress" ? nowIso() : undefined), cart: t.cart ?? (status === "in_progress" ? `CART-${10 + (taskId.charCodeAt(4) % 38)}` : undefined) } : t))
      );
      if (task && status === "in_progress") setOrders((prev) => prev.map((o) => (o.id === task.orderId && (o.status === "allocated" || o.status === "new") ? { ...o, status: "picking" } : o)));
      log({ module: "Picking", action: status === "in_progress" ? "Task started" : status === "paused" ? "Task paused" : "Task updated", entity: taskId, details: task?.orderId ?? "", severity: "info" });
    },
    [pickTasks, log]
  );

  /** Confirm picked quantity for a task line; completes the task and moves the order to packing when done. */
  const confirmPick = React.useCallback(
    (taskId: string, lineIndex: number, qty: number, shortReason?: string) => {
      const task = pickTasks.find((t) => t.id === taskId);
      if (!task) return { completed: false };
      const lines = task.lines.map((l, i) => (i === lineIndex ? { ...l, picked: Math.min(l.quantity, qty) } : l));
      const completed = lines.every((l) => l.picked >= l.quantity);
      if (API_MODE) {
        const sid = apiSession.siteIds.get(task.warehouseId), tid = apiSession.taskIds.get(taskId), lid = apiSession.taskLines.get(`${taskId}|${lineIndex}`);
        if (sid && tid && lid) void runServer(completed ? `${task.orderId} picked` : `${lines[lineIndex].sku} picked`, () => api.confirmPickLine(sid, tid, lid, qty, shortReason));
        return { completed };
      }
      const line = lines[lineIndex];
      setPickTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, lines, status: completed ? "completed" : "in_progress", startedAt: t.startedAt ?? nowIso() } : t)));
      setOrders((prev) =>
        prev.map((o) =>
          o.id === task.orderId
            ? {
                ...o,
                status: completed ? "packing" : o.status === "allocated" || o.status === "new" ? "picking" : o.status,
                lines: o.lines.map((l) => (l.sku === line.sku && l.locationCode === line.locationCode ? { ...l, picked: line.picked } : l)),
              }
            : o
        )
      );
      log({
        module: "Picking",
        action: completed ? "Pick task completed" : "Line picked",
        entity: taskId,
        details: (completed ? `${task.orderId} released to packing` : `${line.sku} × ${line.picked} from ${line.locationCode}`) + (shortReason ? ` · short: ${shortReason}` : ""),
        severity: completed ? "success" : "info",
        source: "RF Scanner",
      });
      return { completed };
    },
    [pickTasks, log]
  );

  /* ───────── Transfers ───────── */
  /** Moves units of one stock record to another location at once (handheld move and putaway). Returns an error text, or undefined when done. */
  const moveStock = React.useCallback(
    (inventoryId: string, toLocationCode: string, quantity: number): string | undefined => {
      const rec = inventory.find((r) => r.id === inventoryId);
      if (!rec) return tr("That stock record no longer exists.");
      const to = locations.find((l) => l.warehouseId === rec.warehouseId && l.code === toLocationCode);
      if (!to) return tr("Unknown location");
      if (to.status !== "active") return tr("That location is not active.");
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > rec.available) return tr("Only {n} available to move.", { n: rec.available });
      if (rec.locationCode === to.code) return tr("The destination is the source location.");
      if (to.capacity - to.occupied < quantity) return tr("Only {n} units of room at {code}.", { n: Math.max(0, to.capacity - to.occupied), code: to.code });
      if (API_MODE) {
        const sid = apiSession.siteIds.get(rec.warehouseId), dest = (apiSession.locationIds.get(rec.warehouseId) ?? []).find((x) => x.code === to.code);
        if (!sid || !dest) return tr("Unknown location");
        void runServer(tr("{quantity} units → {v0}", { quantity, v0: to.code }), () => api.transfer(sid, { inventoryId: rec.id, toLocationId: dest.id, quantity }));
        return undefined;
      }
      applyStockDelta(rec.warehouseId, rec.productId, -quantity, rec.locationCode, rec.lot);
      applyStockDelta(rec.warehouseId, rec.productId, quantity, to.code, rec.lot);
      log({ module: "Transfers", action: "Stock moved", entity: rec.sku, details: `${quantity} × ${rec.sku} · ${rec.locationCode} → ${to.code}`, severity: "success", source: "RF Scanner" });
      return undefined;
    },
    [inventory, locations, applyStockDelta, log]
  );


  const createTransfer = React.useCallback(
    (t: StockTransfer) => {
      if (API_MODE) {
        const sid = apiSession.siteIds.get(t.warehouseId), places = apiSession.locationIds.get(t.warehouseId) ?? [];
        const from = places.find((x) => x.code === t.fromLocation), to = places.find((x) => x.code === t.toLocation);
        if (t.type === "inter-warehouse") { toast.error(tr("Use the Network page"), { description: tr("Transfers between sites are requested, shipped and received there.") }); return; }
        if (!sid || !from || !to) { toast.error(tr("Unknown location"), { description: tr("Choose locations that exist at this site.") }); return; }
        void runServer(tr("Transfer {v0} requested", { v0: t.id }), () => api.createTransferOrder(sid, { number: t.id, type: t.type, fromLocationId: from.id, toLocationId: to.id, reason: t.reason, lines: t.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) }));
        return;
      }
      setTransfers((prev) => [t, ...prev]);
      log({ module: "Transfers", action: "Transfer requested", entity: t.id, details: `${t.lines[0]?.sku} · ${t.fromLocation} → ${t.toLocation}`, severity: "info" });
    },
    [log]
  );
  const setTransferStatus = React.useCallback(
    (id: string, status: StockTransfer["status"]) => {
      const t = transfers.find((x) => x.id === id);
      if (!t) return;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(t.warehouseId), tid = apiSession.transferIds.get(id);
        if (!sid || !tid || status === "draft" || status === "requested") return;
        void runServer(`${id} ${status.replace("_", " ")}`, () => api.transferStatus(sid, tid, status));
        return;
      }
      setTransfers((prev) => prev.map((x) => (x.id === id ? { ...x, status, completedAt: status === "completed" ? nowIso() : x.completedAt, assignedTo: x.assignedTo ?? (status === "in_transit" ? CURRENT_USER.name : undefined) } : x)));
      if (status === "completed") {
        t.lines.forEach((l) => {
          applyStockDelta(t.warehouseId, l.productId, -l.quantity, t.fromLocation);
          if (t.type !== "inter-warehouse") applyStockDelta(t.warehouseId, l.productId, l.quantity, t.toLocation);
        });
      }
      log({ module: "Transfers", action: `Transfer ${status.replace("_", " ")}`, entity: id, details: `${t.fromLocation} → ${t.toLocation}`, severity: status === "completed" ? "success" : status === "cancelled" ? "warning" : "info" });
    },
    [transfers, applyStockDelta, log]
  );

  /* ───────── Adjustments ───────── */
  const createAdjustment = React.useCallback(
    (a: StockAdjustment, requestPostNow = false) => {
      if (API_MODE) {
        const sid = apiSession.siteIds.get(a.warehouseId);
        const rec = inventory.find((r) => r.warehouseId === a.warehouseId && r.productId === a.productId && r.locationCode === a.locationCode);
        if (!sid || !rec) { toast.error(tr("No stock record"), { description: tr("That product has no stock at that location.") }); return; }
        if (a.after === a.before) { toast.error(tr("Nothing to adjust")); return; }
        void runServer(requestPostNow ? "Submitted: a second approver must post it" : "Adjustment submitted", () => api.requestAdjustment(sid, { inventoryId: rec.id, delta: a.after - a.before, reason: packReason(a.reason, a.note) }));
        return;
      }
      // Posting immediately skips the approval step, so it needs the approver permission.
      const postNow = requestPostNow && can(CURRENT_USER.role, "adjustment.approve");
      const rec = postNow ? { ...a, status: "approved" as const, approvedBy: CURRENT_USER.name } : a;
      setAdjustments((prev) => [rec, ...prev]);
      if (postNow) applyStockDelta(a.warehouseId, a.productId, a.after - a.before, a.locationCode);
      log({ module: "Adjustments", action: postNow ? "Adjustment posted" : "Adjustment submitted", entity: a.id, details: `${a.sku} ${a.after - a.before >= 0 ? "+" : ""}${a.after - a.before} · ${a.reason}`, severity: postNow ? "success" : "info" });
    },
    [log, applyStockDelta, inventory]
  );
  const reviewAdjustment = React.useCallback(
    (id: string, decision: "approved" | "rejected") => {
      const a = adjustments.find((x) => x.id === id);
      if (!a || a.status !== "pending") return "This adjustment is no longer pending.";
      // Separation of duties: nobody approves their own request (rejecting it, i.e. withdrawing, is fine).
      if (decision === "approved" && a.requestedBy === CURRENT_USER.name) {
        toast.error(tr("Needs a second person"), { description: tr("{id} was requested by you. Another approver must post it.", { id }) });
        return "Requested by you: a second person must approve it.";
      }
      if (API_MODE) {
        const sid = apiSession.siteIds.get(a.warehouseId), aid = apiSession.adjustmentIds.get(id);
        if (!sid || !aid) return "Unknown adjustment.";
        void runServer(decision === "approved" ? `${id} posted` : `${id} rejected`, () => api.decideAdjustment(sid, aid, decision === "approved"));
        return null;
      }
      setAdjustments((prev) => prev.map((x) => (x.id === id ? { ...x, status: decision, approvedBy: decision === "approved" ? CURRENT_USER.name : undefined } : x)));
      if (decision === "approved") applyStockDelta(a.warehouseId, a.productId, a.after - a.before, a.locationCode);
      log({ module: "Adjustments", action: decision === "approved" ? "Adjustment posted" : "Adjustment rejected", entity: id, details: `${a.sku} ${a.after - a.before >= 0 ? "+" : ""}${a.after - a.before}`, severity: decision === "approved" ? "success" : "warning" });
      return null;
    },
    [adjustments, applyStockDelta, log]
  );


  /* ───────── Cycle counts ───────── */
  /** Send one count-sheet action to the server and reload. */
  const countCall = React.useCallback((id: string, action: "start" | "submit" | "approve" | "recount" | "cancel", label: string) => {
    const c = cycleCounts.find((x) => x.id === id), sid = c && apiSession.siteIds.get(c.warehouseId), cid = apiSession.countIds.get(id);
    if (!sid || !cid) return Promise.resolve(false);
    return runServer(`${id}: ${label}`, () => api.countAction(sid, cid, action));
  }, [cycleCounts]);

  const createCycleCount = React.useCallback(
    (c: CycleCount) => {
      if (API_MODE) {
        const sid = apiSession.siteIds.get(c.warehouseId);
        if (!sid) return;
        void runServer(tr("Count {v0} scheduled", { v0: c.id }), () => api.createCount(sid, { number: c.id, name: c.name, scope: c.scope, scheduledFor: c.scheduledFor, inventoryIds: c.lines.map((l) => l.inventoryId) }));
        return;
      }
      setCycleCounts((prev) => [c, ...prev]);
      log({ module: "Cycle counts", action: "Count scheduled", entity: c.id, details: tr("{v0} · {v1} lines", { v0: c.name, v1: c.lines.length }), severity: "info" });
    },
    [log]
  );

  const startCycleCount = React.useCallback(
    (id: string) => {
      if (API_MODE) return void countCall(id, "start", "Count started");
      setCycleCounts((prev) => prev.map((c) => (c.id === id && c.status === "scheduled" ? { ...c, status: "in_progress", assignedTo: c.assignedTo ?? CURRENT_USER.name } : c)));
      log({ module: "Cycle counts", action: "Count started", entity: id, details: tr("Blind count in progress"), severity: "info" });
    },
    [log, countCall]
  );

  /** Record a counted quantity for one line. Counted quantities are editable until the count is submitted. */
  const recordCount = React.useCallback((id: string, inventoryId: string, counted: number | undefined) => {
    if (API_MODE) {
      // Saved as you type: update the screen at once, persist in the background, and only speak up if the server refuses.
      const c = cycleCounts.find((x) => x.id === id), sid = c && apiSession.siteIds.get(c.warehouseId), cid = apiSession.countIds.get(id);
      if (!sid || !cid) return;
      setCycleCounts((prev) => prev.map((x) => (x.id === id && x.status === "in_progress" ? { ...x, lines: x.lines.map((l) => (l.inventoryId === inventoryId ? { ...l, counted } : l)) } : x)));
      api.recordCount(sid, cid, inventoryId, counted ?? null).catch((e: Error) => { toast.error(tr("The count was not saved"), { description: e.message }); void apiSession.refresh(); });
      return;
    }
    setCycleCounts((prev) =>
      prev.map((c) => (c.id === id && c.status === "in_progress" ? { ...c, lines: c.lines.map((l) => (l.inventoryId === inventoryId ? { ...l, counted } : l)) } : c))
    );
  }, [cycleCounts]);

  /** Submit a fully counted sheet. Counts with variances go to review; clean counts complete immediately. */
  const submitCycleCount = React.useCallback(
    (id: string) => {
      const c = cycleCounts.find((x) => x.id === id);
      if (!c || c.status !== "in_progress" || !isCountComplete(c)) return undefined;
      const s = countSummary(c);
      if (API_MODE) { void countCall(id, "submit", s.variances > 0 ? "submitted for review" : "completed"); return s.variances > 0 ? "review" : "completed"; }
      const status = s.variances > 0 ? "review" : "completed";
      setCycleCounts((prev) => prev.map((x) => (x.id === id ? { ...x, status, completedAt: status === "completed" ? nowIso() : undefined } : x)));
      if (status === "completed") setLocations((prev) => prev.map((l) => (c.lines.some((cl) => cl.locationCode === l.code) && l.warehouseId === c.warehouseId ? { ...l, lastCountedAt: nowIso() } : l)));
      log({ module: "Cycle counts", action: status === "review" ? "Count submitted for review" : "Count completed", entity: id, details: tr("{v0} variance{n1:|s} · accuracy {v2}%", { v0: s.variances, n1: s.variances, v2: (s.accuracy * 100).toFixed(1) }), severity: status === "review" ? "warning" : "success", source: "RF Scanner" });
      return status;
    },
    [cycleCounts, log, countCall]
  );

  /** Approve a count under review: every variance becomes a posted adjustment and stock is corrected. */
  const approveCycleCount = React.useCallback(
    (id: string) => {
      const c = cycleCounts.find((x) => x.id === id);
      if (!c || c.status !== "review") return 0;
      if (c.assignedTo && c.assignedTo === CURRENT_USER.name) {
        toast.error(tr("Needs a second person"), { description: tr("{id} was counted by you. Another approver must sign it off.", { id }) });
        return 0;
      }
      const variances = c.lines.filter((l) => lineVariance(l) !== 0);
      if (API_MODE) { void countCall(id, "approve", "approved and posted"); return variances.length; }
      const stamp = nowIso();
      const adjs: StockAdjustment[] = variances.map((l, i) => ({
        id: `ADJ-${id.replace("CC-", "")}${i + 1}`,
        warehouseId: c.warehouseId,
        productId: l.productId,
        sku: l.sku,
        productName: l.productName,
        locationCode: l.locationCode,
        before: l.expected,
        after: l.counted ?? l.expected,
        reason: "Cycle count",
        note: `From ${id}`,
        requestedBy: c.assignedTo ?? CURRENT_USER.name,
        approvedBy: CURRENT_USER.name,
        createdAt: stamp,
        status: "approved",
        valueImpact: lineValueImpact(l),
      }));
      setAdjustments((prev) => [...adjs, ...prev]);
      adjs.forEach((a) => applyStockDelta(a.warehouseId, a.productId, a.after - a.before, a.locationCode));
      setCycleCounts((prev) => prev.map((x) => (x.id === id ? { ...x, status: "completed", completedAt: stamp } : x)));
      setLocations((prev) => prev.map((l) => (l.warehouseId === c.warehouseId && c.lines.some((cl) => cl.locationCode === l.code) ? { ...l, lastCountedAt: stamp } : l)));
      log({ module: "Cycle counts", action: "Count approved", entity: id, details: tr("{v0} adjustment{n1:|s} posted", { v0: adjs.length, n1: adjs.length }), severity: "success" });
      return adjs.length;
    },
    [cycleCounts, applyStockDelta, log, countCall]
  );

  /** Send a count in review back for a recount: counted quantities are cleared for lines with variances. */
  const requestRecount = React.useCallback(
    (id: string) => {
      if (API_MODE) return void countCall(id, "recount", "sent back for recount");
      setCycleCounts((prev) => prev.map((c) => (c.id === id && c.status === "review" ? { ...c, status: "in_progress", lines: c.lines.map((l) => (lineVariance(l) !== 0 ? { ...l, counted: undefined } : l)) } : c)));
      log({ module: "Cycle counts", action: "Recount requested", entity: id, details: tr("Variance lines cleared for recount"), severity: "warning" });
    },
    [log, countCall]
  );

  const cancelCycleCount = React.useCallback(
    (id: string) => {
      if (API_MODE) return void countCall(id, "cancel", "cancelled");
      setCycleCounts((prev) => prev.map((c) => (c.id === id && c.status !== "completed" ? { ...c, status: "cancelled" } : c)));
      log({ module: "Cycle counts", action: "Count cancelled", entity: id, details: tr("No stock was changed"), severity: "warning" });
    },
    [log, countCall]
  );

  /* ───────── Returns ───────── */
  const createReturn = React.useCallback(
    (r: ReturnOrder) => {
      if (API_MODE) {
        const sid = apiSession.siteIds.get(r.warehouseId);
        if (!sid) return;
        void runServer(tr("Return {v0} requested", { v0: r.id }), () => api.createRma(sid, { number: r.id, orderNumber: r.orderId, customer: r.customerName, reason: r.reason, lines: r.lines.map((l) => ({ productId: l.productId, quantity: l.quantity, unitPrice: l.unitPrice })) }));
        return;
      }
      setReturns((prev) => [r, ...prev]);
      log({ module: "Returns", action: "Return requested", entity: r.id, details: `${r.orderId} · ${r.customerName}`, severity: "info" });
    },
    [log]
  );

  const reviewReturn = React.useCallback(
    (id: string, decision: "authorized" | "rejected") => {
      if (API_MODE) {
        const r = returns.find((x) => x.id === id), sid = r && apiSession.siteIds.get(r.warehouseId), rid = apiSession.returnIds.get(id);
        if (!sid || !rid) return;
        void runServer(decision === "authorized" ? `${id} authorized` : `${id} rejected`, () => api.reviewRma(sid, rid, decision));
        return;
      }
      setReturns((prev) => prev.map((r) => (r.id === id && r.status === "requested" ? { ...r, status: decision } : r)));
      log({ module: "Returns", action: decision === "authorized" ? "Return authorized" : "Return rejected", entity: id, details: decision === "authorized" ? "Customer may ship items back" : "No stock or refund impact", severity: decision === "authorized" ? "info" : "warning" });
    },
    [log, returns]
  );

  /** Book in a returned parcel: quantity received and a disposition per line. Restockable units return to inventory. */
  const receiveReturn = React.useCallback(
    (id: string, lines: { productId: string; receivedQty: number; disposition: ReturnDisposition }[]) => {
      const r = returns.find((x) => x.id === id);
      if (!r || r.status !== "authorized") return undefined;
      const updated = r.lines.map((l) => {
        const m = lines.find((x) => x.productId === l.productId);
        return m ? { ...l, receivedQty: m.receivedQty, disposition: m.disposition } : l;
      });
      if (!isReceiptComplete(updated)) return undefined;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(r.warehouseId), rid = apiSession.returnIds.get(id), places = apiSession.locationIds.get(r.warehouseId) ?? [];
        if (!sid || !rid) return undefined;
        const payload = updated.map((l) => {
          const there = inventory.find((x) => x.warehouseId === r.warehouseId && x.productId === l.productId);
          return { productId: l.productId, receivedQty: l.receivedQty, disposition: l.disposition ?? "scrap", locationId: (places.find((x) => x.id === there?.locationId) ?? places.find((x) => x.type === "staging" || x.type === "dock") ?? places[0])?.id };
        });
        void runServer(tr("{id} received", { id }), () => api.receiveRma(sid, rid, payload));
        return { refund: refundValue(updated), restocked: stockMovements(updated).reduce((t, m) => t + m.quantity, 0) };
      }
      const stamp = nowIso();
      stockMovements(updated).forEach((m) => {
        const target = inventory.find((x) => x.warehouseId === r.warehouseId && x.productId === m.productId);
        applyStockDelta(r.warehouseId, m.productId, m.quantity, target?.locationCode);
      });
      setReturns((prev) => prev.map((x) => (x.id === id ? { ...x, status: "closed", lines: updated, receivedAt: stamp, closedAt: stamp } : x)));
      const refund = refundValue(updated);
      log({ module: "Returns", action: "Return received", entity: id, details: tr("{v0} units · refund ${v1}", { v0: updated.reduce((s, l) => s + l.receivedQty, 0), v1: refund.toFixed(2) }), severity: "success" });
      return { refund, restocked: stockMovements(updated).reduce((s, m) => s + m.quantity, 0) };
    },
    [returns, inventory, applyStockDelta, log]
  );


  /* ───────── Stock status, expiry and LPNs ───────── */
  /** Replace the working copy with what the server says (API mode). Collections the server does not serve yet are emptied, not left as demo data. */
  const hydrate = React.useCallback((d: { products: Product[]; locations: Location[]; inventory: InventoryRecord[]; ledger: LedgerEntry[]; orders: Order[]; inbound: InboundShipment[]; transfers: StockTransfer[]; adjustments: StockAdjustment[]; returns: ReturnOrder[]; counts: CycleCount[]; shipments: Shipment[]; appointments: DockAppointment[]; inspections: Inspection[]; serials: SerialUnit[]; kits: Kit[]; kitBuilds: KitBuild[]; documents: StoredDocument[]; lpns: Lpn[]; pickTasks: PickTask[]; invoices: Invoice[]; rateCard?: RateCard; customers: Customer[]; suppliers: Supplier[]; employees: Employee[]; rules: Record<string, unknown> | null; warehouses?: { id: WarehouseId; name: string; city: string }[] }) => {
    prevInventory.current = d.inventory;
    if (d.warehouses?.length) setWarehouses(d.warehouses);
    setProducts(d.products); setLocations(d.locations); setInventory(d.inventory); setLedger(d.ledger);
    // Receiving stages the server does not model (arrived, quality check, putaway) live on screen until the ASN completes.
    setInbound((prev) => d.inbound.map((n) => { const l = prev.find((x) => x.id === n.id); return l && n.status !== "completed" && INBOUND_STAGES.indexOf(l.status) > INBOUND_STAGES.indexOf(n.status) ? { ...n, status: l.status, lines: l.lines, arrivedAt: l.arrivedAt, dock: l.dock } : n; }));
    setOrders(d.orders); setPickTasks(d.pickTasks); setTransfers(d.transfers); setAdjustments(d.adjustments); setCycleCounts(d.counts); setShipments(d.shipments); setAppointments(d.appointments); setInspections(d.inspections); setSerials(d.serials); setKits(d.kits); setKitBuilds(d.kitBuilds); setDocuments(d.documents); setInvoices(d.invoices); if (d.rateCard) setRateCardState(d.rateCard); setCustomers(d.customers); setSuppliers(d.suppliers); setEmployees(d.employees); if (d.rules) setRulesState(d.rules as unknown as WmsRules); setReturns(d.returns); setLpns(d.lpns); setActivity([]); setNotifications([]);
  }, []);

  const setInventoryHold = React.useCallback(
    (id: string, hold: HoldStatus, reason?: string) => {
      const r = inventory.find((x) => x.id === id);
      if (!r) return;
      if (API_MODE) {
        const siteId = apiSession.siteIds.get(r.warehouseId);
        if (!siteId) return;
        api.setHold(siteId, id, hold === "available" ? null : hold, reason?.trim() || "Changed in the web app")
          .then(() => apiSession.refresh())
          .then(() => toast.success(hold === "available" ? "Stock released from hold" : `Stock set to ${hold.replace("_", " ")}`))
          .catch((e: Error) => toast.error(tr("The server refused the change"), { description: e.message }));
        return;
      }
      setInventory((prev) => prev.map((x) => (x.id === id ? { ...x, hold: hold === "available" ? undefined : hold, updatedAt: nowIso() } : x)));
      log({ module: "Inventory", action: hold === "available" ? "Stock released from hold" : `Stock set to ${hold.replace("_", " ")}`, entity: r.sku, details: tr("{v0} · lot {v1}{v2}", { v0: r.locationCode, v1: r.lot, v2: reason ? ` · ${reason}` : "" }), severity: hold === "available" ? "success" : "warning" });
    },
    [inventory, log]
  );

  /** Put every expired, unheld record at this site on "expired" hold so it can never be allocated. */
  const quarantineExpired = React.useCallback(() => {
    const now = new Date(nowIso());
    const ids = inventory.filter((r) => r.warehouseId === warehouseId && r.total > 0 && isExpired(r, now) && r.hold !== "expired").map((r) => r.id);
    if (!ids.length) return 0;
    if (API_MODE) {
      const sid = apiSession.siteIds.get(warehouseId);
      if (sid) void runServer(tr("{v0} expired record{n1:|s} quarantined", { v0: ids.length, n1: ids.length }), () => api.quarantineExpired(sid));
      return ids.length;
    }
    const set = new Set(ids);
    setInventory((prev) => prev.map((x) => (set.has(x.id) ? { ...x, hold: "expired", updatedAt: nowIso() } : x)));
    log({ module: "Inventory", action: "Expired stock quarantined", entity: warehouseId, details: tr("{v0} record{n1:|s}", { v0: ids.length, n1: ids.length }), severity: "warning" });
    return ids.length;
  }, [inventory, warehouseId, log]);

  const moveLpn = React.useCallback(
    (id: string, toCode: string): string | null => {
      const l = lpns.find((x) => x.id === id);
      if (!l) return "LPN not found.";
      const dest = locations.find((x) => x.warehouseId === l.warehouseId && x.code === toCode);
      if (API_MODE) {
        const sid = apiSession.siteIds.get(l.warehouseId), lid = apiSession.lpnIds.get(id);
        const to = apiSession.locationIds.get(l.warehouseId)?.find((x) => x.code === toCode);
        if (!sid || !lid) return "Not connected to the server.";
        if (!to) return "Location not found.";
        void runServer(tr("{id} moved to {toCode}", { id, toCode }), () => api.moveLpn(sid, lid, to.id));
        return null;
      }
      const err = canMoveLpn(l, dest, inventory);
      if (err) return err;
      applyStockDelta(l.warehouseId, l.productId, -l.quantity, l.locationCode);
      applyStockDelta(l.warehouseId, l.productId, l.quantity, toCode, l.lot);
      setInventory((prev) => prev.map((r) => (r.warehouseId === l.warehouseId && r.locationCode === toCode && r.productId === l.productId && !r.expiresAt && l.expiresAt ? { ...r, expiresAt: l.expiresAt } : r)));
      setLpns((prev) => prev.map((x) => (x.id === id ? { ...x, locationCode: toCode } : x)));
      log({ module: "Inventory", action: "LPN moved", entity: id, details: `${l.sku} × ${l.quantity}: ${l.locationCode} → ${toCode}`, severity: "info", source: "RF Scanner" });
      return null;
    },
    [lpns, locations, inventory, applyStockDelta, log]
  );

  const splitLpn = React.useCallback(
    (id: string, quantity: number): string | null => {
      const l = lpns.find((x) => x.id === id);
      if (!l) return "LPN not found.";
      if (API_MODE) {
        const sid = apiSession.siteIds.get(l.warehouseId), lid = apiSession.lpnIds.get(id);
        if (!sid || !lid) return "Not connected to the server.";
        if (!Number.isInteger(quantity) || quantity < 1 || quantity >= l.quantity) return `Enter a whole number below the ${l.quantity} units on this LPN.`;
        void runServer(tr("{id} split", { id }), () => api.splitLpn(sid, lid, quantity));
        return null;
      }
      const r = splitLpnLine(l, quantity, `LPN-${String(nextLpnNumber(lpns)).padStart(8, "0")}`);
      if (!r.ok) return r.error;
      setLpns((prev) => prev.flatMap((x) => (x.id === id ? [r.kept, r.created] : [x])));
      log({ module: "Inventory", action: "LPN split", entity: id, details: tr("{quantity} units → {v0}", { quantity, v0: r.created.id }), severity: "info" });
      return null;
    },
    [lpns, log]
  );

  /** Label loose stock in pallet locations with LPNs (server only). */
  const generateLpns = React.useCallback(() => {
    const sid = apiSession.siteIds.get(warehouseId);
    if (sid) void runServer(tr("Pallet labels created"), () => api.generateLpns(sid));
  }, [warehouseId]);

  const mergeLpns = React.useCallback(
    (ids: string[]): string | null => {
      if (API_MODE) {
        const chosen = lpns.filter((x) => ids.includes(x.id));
        const sid = chosen[0] && apiSession.siteIds.get(chosen[0].warehouseId);
        const uuids = chosen.map((x) => apiSession.lpnIds.get(x.id)).filter((x): x is string => !!x);
        const local = mergeLpnList(chosen);
        if (!local.ok) return local.error;
        if (!sid || uuids.length !== chosen.length) return "Not connected to the server.";
        void runServer(tr("{v0} LPNs merged", { v0: chosen.length }), () => api.mergeLpns(sid, uuids));
        return null;
      }
      const r = mergeLpnList(lpns.filter((x) => ids.includes(x.id)));
      if (!r.ok) return r.error;
      setLpns((prev) => prev.filter((x) => !r.removed.includes(x.id)).map((x) => (x.id === r.merged.id ? r.merged : x)));
      log({ module: "Inventory", action: "LPNs merged", entity: r.merged.id, details: tr("{v0} LPNs → {v1} units", { v0: ids.length, v1: r.merged.quantity }), severity: "info" });
      return null;
    },
    [lpns, log]
  );


  /** Split the short quantity of a partially allocated order into its own order, so the rest can ship now. */
  const createBackorderOrder = React.useCallback(
    (id: string): string | null => {
      const o = orders.find((x) => x.id === id);
      const child = o ? backorderChild(o, nowIso()) : null;
      if (!o || !child) return null;
      if (orders.some((x) => x.id === child.id)) return null;
      setOrders((prev) => [child, ...prev.map((x) => (x.id === id ? { ...x, backorder: undefined } : x))]);
      log({ module: "Outbound", action: "Backorder order created", entity: child.id, details: tr("Split from {id}: {v0}", { id, v0: child.lines.map((l) => `${l.sku} × ${l.quantity}`).join(", ") }), severity: "info" });
      return child.id;
    },
    [orders, log]
  );

  /** Buy labels for an order: one tracking number per carton. Refuses if the order already has a live shipment. */
  const createShipment = React.useCallback(
    (orderId: string, rate: { carrier: string; service: string; cost: number; days: number }, cartons: { cartonCode: string; weightKg: number; items: ShipmentCarton["items"] }[]): Shipment | null => {
      const o = orders.find((x) => x.id === orderId);
      if (!o || !cartons.length || shipments.some((s) => s.orderId === orderId && s.status === "labelled")) return null;
      let base = shipments.length + 1;
      if (API_MODE) while (shipments.some((s) => s.id === `SHP-${String(10000 + base)}`)) base++;
      const sh: Shipment = {
        id: `SHP-${String(10000 + base)}`, orderId, warehouseId: o.warehouseId, carrier: rate.carrier, service: rate.service, cost: rate.cost, transitDays: rate.days,
        cartons: cartons.map((c, i) => ({ seq: i + 1, cartonCode: c.cartonCode, weightKg: c.weightKg, items: c.items, tracking: trackingNumber(rate.carrier, base * 100 + i + 1) })),
        createdAt: nowIso(), createdBy: CURRENT_USER.name, status: "labelled",
      };
      if (API_MODE) {
        // The screens need the labels at once; the server keeps the record and a refusal puts things back as the server has them.
        const sid = apiSession.siteIds.get(o.warehouseId), oid = apiSession.orderIds.get(orderId);
        if (!sid || !oid) return null;
        void runServer(tr("Labels {v0} saved", { v0: sh.id }), () => api.createShipment(sid, { number: sh.id, orderId: oid, carrier: rate.carrier, service: rate.service, cost: rate.cost, transitDays: rate.days, cartons: sh.cartons.map((c) => ({ cartonCode: c.cartonCode, weightKg: c.weightKg, tracking: c.tracking, items: c.items.map((i) => ({ productId: i.productId, quantity: i.quantity })) })) }));
      }
      setShipments((prev) => [sh, ...prev]);
      setOrders((prev) => prev.map((x) => (x.id === orderId ? { ...x, carrier: rate.carrier, service: rate.service, trackingNumber: sh.cartons[0].tracking, cartons: sh.cartons.length, weightKg: Math.round(sh.cartons.reduce((t, c) => t + c.weightKg, 0) * 100) / 100 } : x)));
      log({ module: "Outbound", action: "Shipping labels created", entity: sh.id, details: tr("{orderId} · {v0} {v1} · {v2} carton(s) · ${v3}", { orderId, v0: rate.carrier, v1: rate.service, v2: sh.cartons.length, v3: rate.cost.toFixed(2) }), severity: "info" });
      return sh;
    },
    [orders, shipments, log]
  );
  const voidShipment = React.useCallback(
    (id: string): boolean => {
      const sh = shipments.find((s) => s.id === id);
      const o = sh && orders.find((x) => x.id === sh.orderId);
      if (!sh || sh.status !== "labelled" || !o || o.status === "shipped" || o.status === "delivered") return false;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(sh.warehouseId), hid = apiSession.shipmentIds.get(id);
        if (!sid || !hid) return false;
        void runServer(tr("Labels {id} voided", { id }), () => api.voidShipment(sid, hid));
        return true;
      }
      setShipments((prev) => prev.map((s) => (s.id === id ? { ...s, status: "voided" } : s)));
      setOrders((prev) => prev.map((x) => (x.id === sh.orderId ? { ...x, trackingNumber: undefined } : x)));
      log({ module: "Outbound", action: "Shipping labels voided", entity: id, details: `${sh.orderId} · ${sh.carrier} ${sh.service}`, severity: "warning" });
      return true;
    },
    [shipments, orders, log]
  );

  /* ───────── Dock, quality, kitting ───────── */
  const scheduleAppointment = React.useCallback(
    (a: Omit<DockAppointment, "id" | "status">): string[] => {
      let n = appointments.length + 1;
      if (API_MODE) while (appointments.some((x) => x.id === `APT-${String(1000 + n)}`)) n++;
      const full: DockAppointment = { ...a, id: `APT-${String(1000 + n)}`, status: "scheduled" };
      const doors = locations.filter((l) => l.warehouseId === a.warehouseId && l.type === "dock").map((l) => l.code);
      const errs = validateAppointment(appointments, full, doors);
      if (errs.length) return errs;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(a.warehouseId), door = (apiSession.locationIds.get(a.warehouseId) ?? []).find((x) => x.code === a.door);
        if (!sid || !door) return ["Unknown dock door."];
        void runServer(tr("Appointment {v0} booked", { v0: full.id }), () => api.bookAppointment(sid, { number: full.id, doorId: door.id, direction: a.direction, carrier: a.carrier, ref: a.ref, start: a.start, end: a.end }));
        return [];
      }
      setAppointments((prev) => [full, ...prev]);
      log({ module: "Inbound", action: "Dock appointment booked", entity: full.id, details: `${full.door} · ${full.carrier} · ${full.start.slice(11, 16)}–${full.end.slice(11, 16)}`, severity: "info" });
      return [];
    },
    [appointments, locations, log]
  );
  const setAppointmentStatus = React.useCallback(
    (id: string, status: DockAppointment["status"]) => {
      const a = appointments.find((x) => x.id === id);
      if (!a || a.status === "completed" || a.status === "cancelled") return;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(a.warehouseId), aid = apiSession.appointmentIds.get(id);
        if (!sid || !aid || status === "scheduled") return;
        void runServer(`${id}: ${status.replace("_", " ")}`, () => api.appointmentStatus(sid, aid, status));
        return;
      }
      setAppointments((prev) => prev.map((x) => (x.id === id ? { ...x, status } : x)));
      log({ module: "Inbound", action: `Dock appointment ${status.replace("_", " ")}`, entity: id, details: `${a.door} · ${a.carrier}`, severity: status === "no_show" ? "warning" : "info" });
    },
    [appointments, log]
  );
  const assignCrossDock = React.useCallback(
    (m: CrossDockMatch) => {
      const note = `Cross-dock: ${m.quantity} × ${m.sku} from ${m.asnId} to ${m.orderId}`;
      setInbound((prev) => prev.map((x) => (x.id === m.asnId ? { ...x, notes: [x.notes, note].filter(Boolean).join(" · ") } : x)));
      setOrders((prev) => prev.map((x) => (x.id === m.orderId ? { ...x, notes: [x.notes, note].filter(Boolean).join(" · ") } : x)));
      log({ module: "Inbound", action: "Cross-dock assigned", entity: m.asnId, details: note, severity: "info" });
    },
    [log]
  );

  const createInspection = React.useCallback(
    (inventoryId: string, kind: Inspection["kind"], notes?: string): Inspection | null => {
      const r = inventory.find((x) => x.id === inventoryId);
      if (!r || r.total <= 0 || inspections.some((i) => i.inventoryId === inventoryId && i.status === "pending")) return null;
      const plan = samplingPlan(r.total);
      let n = inspections.length + 1;
      if (API_MODE) while (inspections.some((x) => x.id === `QC-${String(1000 + n)}`)) n++;
      const base = { id: `QC-${String(1000 + n)}`, warehouseId: r.warehouseId, kind, inventoryId, sku: r.sku, lot: r.lot, locationCode: r.locationCode, lotSize: r.total, sampleSize: plan.sampleSize, acceptNumber: plan.acceptNumber, notes, createdAt: nowIso() };
      const ins: Inspection = kind === "damage"
        ? { ...base, defects: 0, critical: true, status: "failed", disposition: "quarantine", inspector: CURRENT_USER.name }
        : { ...base, defects: 0, critical: false, status: "pending" };
      if (API_MODE) {
        const sid = apiSession.siteIds.get(r.warehouseId);
        if (!sid) return null;
        void runServer(kind === "damage" ? "Damage reported" : "QC inspection opened", () => api.openInspection(sid, { number: ins.id, inventoryId, kind, notes }));
        return ins;
      }
      setInspections((prev) => [ins, ...prev]);
      const hold = kind === "damage" ? "damaged" : "qc_hold";
      setInventory((prev) => prev.map((x) => (x.id === inventoryId ? { ...x, hold, updatedAt: nowIso() } : x)));
      log({ module: "Inventory", action: kind === "damage" ? "Damage reported" : "QC inspection opened", entity: ins.id, details: tr("{v0} · lot {v1} · {v2}{v3}", { v0: r.sku, v1: r.lot, v2: r.locationCode, v3: notes ? ` · ${notes}` : "" }), severity: "warning" });
      return ins;
    },
    [inventory, inspections, log]
  );
  const recordInspection = React.useCallback(
    (id: string, defects: number, critical: boolean, notes?: string): string | null => {
      const ins = inspections.find((x) => x.id === id);
      if (!ins || ins.status !== "pending") return "Inspection is not open.";
      let verdict;
      try { verdict = judge(ins.sampleSize, ins.acceptNumber, defects, critical); } catch (e) { return (e as Error).message; }
      const hold = holdFor(verdict.disposition, "qc");
      if (API_MODE) {
        const sid = apiSession.siteIds.get(ins.warehouseId), nid = apiSession.inspectionIds.get(id);
        if (!sid || !nid) return "Inspection is not open.";
        void runServer(verdict.passed ? "QC passed, stock released" : `QC failed, stock ${verdict.disposition}`, () => api.recordInspection(sid, nid, { defects, critical, notes }));
        return null;
      }
      setInspections((prev) => prev.map((x) => (x.id === id ? { ...x, defects, critical, notes: notes ?? x.notes, status: verdict.passed ? "passed" : "failed", disposition: verdict.disposition, inspector: CURRENT_USER.name } : x)));
      setInventory((prev) => prev.map((x) => (x.id === ins.inventoryId ? { ...x, hold: hold === "available" ? undefined : hold, updatedAt: nowIso() } : x)));
      log({ module: "Inventory", action: verdict.passed ? "QC passed, stock released" : `QC failed, stock ${verdict.disposition}`, entity: id, details: tr("{v0} · {defects}/{v1} defects (accept ≤ {v2}){v3}", { v0: ins.sku, defects, v1: ins.sampleSize, v2: ins.acceptNumber, v3: critical ? tr(" · critical") : tr("") }), severity: verdict.passed ? "success" : "warning" });
      return null;
    },
    [inspections, log]
  );

  /** Consume components and add finished kits. Returns an error message, or null on success. */
  const buildKit = React.useCallback(
    (kitId: string, qty: number): string | null => {
      const kit = kits.find((k) => k.id === kitId);
      if (!kit) return "Unknown kit.";
      const draws = planBuild(kit, qty, inventory, warehouseId);
      if (!draws) return "Not enough available components.";
      if (API_MODE) {
        const sid = apiSession.siteIds.get(warehouseId);
        if (!sid) return "Not connected to the server.";
        void runServer(tr("Kits assembled"), () => api.buildKit(sid, kitId, { number: `KB-${Date.now().toString(36).toUpperCase()}`, quantity: qty }));
        return null;
      }
      for (const d of draws) applyStockDelta(warehouseId, d.productId, -d.take, d.locationCode, d.lot);
      setKitBuilds((prev) => [{ id: `KB-${String(1000 + prev.length + 1)}`, warehouseId, kitId, quantity: qty, createdAt: nowIso(), by: CURRENT_USER.name }, ...prev]);
      log({ module: "Inventory", action: "Kits assembled", entity: kit.sku, details: tr("{qty} × {v0} · {v1} component draws", { qty, v0: kit.name, v1: draws.length }), severity: "success" });
      return null;
    },
    [kits, inventory, warehouseId, applyStockDelta, log]
  );

  /* ───────── Billing and import ───────── */
  const generateInvoice = React.useCallback(
    (customerId: string, from: string, to: string): Invoice | string => {
      const c = customers.find((x) => x.id === customerId);
      if (!c) return "Unknown customer.";
      if (!(from <= to)) return "The period end must not be before its start.";
      if (API_MODE) {
        void runServer(tr("Invoice issued"), () => api.issueInvoice({ customer: c.name, from, to }));
        return undefined as unknown as Invoice;
      }
      const billed = new Set(invoices.filter((i) => i.status !== "void").flatMap((i) => i.orderIds));
      const eligible = billableOrders(orders, customerId, from, to, billed);
      const inv = buildInvoice(c, eligible, shipments, rateCard, from, to, `INV-${String(10000 + invoices.length + 1)}`, nowIso());
      if (!inv) return "No shipped, unbilled orders in that period.";
      setInvoices((prev) => [inv, ...prev]);
      log({ module: "Outbound", action: "Invoice issued", entity: inv.id, details: tr("{v0} · {v1} orders · ${v2}", { v0: c.name, v1: inv.orderIds.length, v2: inv.total.toFixed(2) }), severity: "info" });
      return inv;
    },
    [customers, orders, invoices, shipments, rateCard, log]
  );
  const setInvoiceStatus = React.useCallback(
    (id: string, status: Invoice["status"]) => {
      const i = invoices.find((x) => x.id === id);
      if (!i || i.status === "void" || (i.status === "paid" && status !== "paid")) return;
      if (API_MODE) {
        const sid = apiSession.invoiceIds.get(id);
        if (!sid || status === "issued") return;
        void runServer(`${id} ${status === "paid" ? "marked paid" : "voided"}`, () => api.invoiceStatus(sid, status));
        return;
      }
      setInvoices((prev) => prev.map((x) => (x.id === id ? { ...x, status } : x)));
      log({ module: "Outbound", action: `Invoice ${status}`, entity: id, details: `${i.customerName} · $${i.total.toFixed(2)}`, severity: status === "void" ? "warning" : "info" });
    },
    [invoices, log]
  );
  const setRateCard = React.useCallback(
    (c: RateCard): string[] => {
      const errs = validateRateCard(c);
      if (errs.length) return errs;
      if (API_MODE) {
        void runServer(tr("Rate card saved"), () => api.saveRateCard(c as unknown as Record<string, number>));
        return [];
      }
      setRateCardState(c);
      log({ module: "System", action: "Rate card updated", entity: "Billing", details: tr("Billing rates changed; existing invoices are unchanged"), severity: "info" });
      return [];
    },
    [log]
  );
  /** Apply validated import rows: update matching SKUs, create new ones. Returns counts. */
  const importProducts = React.useCallback(
    (rows: { sku: string; values: Partial<Product> }[]): { created: number; updated: number } => {
      let created = 0, updated = 0;
      if (API_MODE) {
        const known = new Set(products.map((p) => p.sku.toUpperCase()));
        const pick = (v: Partial<Product>) => Object.fromEntries(Object.entries({ name: v.name, barcode: v.barcode && /^\d{8,14}$/.test(v.barcode) ? v.barcode : undefined, uom: v.uom, unitsPerCase: v.unitsPerCase, weightKg: v.weightKg, unitCost: v.unitCost, unitPrice: v.unitPrice, minStock: v.minStock, maxStock: v.maxStock }).filter(([, x]) => x !== undefined && x !== ""));
        for (const r of rows) { if (known.has(r.sku.toUpperCase())) updated++; else created++; }
        void runServer(tr("Import applied: {created} created, {updated} updated", { created, updated }), () => api.importProducts(rows.map((r) => ({ sku: r.sku, ...pick(r.values) }))));
        return { created, updated };
      }
      const now = nowIso();
      const byUpper = new Map(products.map((p) => [p.sku.toUpperCase(), p]));
      const next: Product[] = [];
      for (const r of rows) {
        const cur = byUpper.get(r.sku);
        if (cur) { next.push({ ...cur, ...r.values, sku: cur.sku, updatedAt: now }); updated++; }
        else {
          next.push({ id: uid("prod"), sku: r.sku, name: r.values.name ?? r.sku, barcode: r.values.barcode ?? "", category: CATEGORIES[0], brand: "Imported", description: "", uom: "EA", unitsPerCase: 1, weightKg: r.values.weightKg ?? 0, dimensions: { length: 20, width: 15, height: 10 }, minStock: r.values.minStock ?? 0, maxStock: r.values.maxStock ?? 0, reorderQty: r.values.minStock ?? 0, supplierId: seed.suppliers[0]?.id ?? "", unitCost: r.values.unitCost ?? 0, unitPrice: r.values.unitPrice ?? 0, storage: "ambient", status: "active", createdAt: now, updatedAt: now });
          created++;
        }
      }
      const changed = new Map(next.map((p) => [p.id, p]));
      setProducts((prev) => [...next.filter((p) => !prev.some((x) => x.id === p.id)), ...prev.map((x) => changed.get(x.id) ?? x)]);
      log({ module: "Products", action: "Bulk import applied", entity: "Catalog", details: tr("{created} created, {updated} updated", { created, updated }), severity: "success" });
      return { created, updated };
    },
    [products, seed.suppliers, log]
  );

  /* Stock ledger: every change to on-hand, whatever caused it, is recorded with the action that was logged with it. */
  const prevInventory = React.useRef(inventory);
  const ledgerSeq = React.useRef(1);
  const latestActivity = React.useRef(activity);
  latestActivity.current = activity;
  React.useEffect(() => {
    if (API_MODE) return; // the server's ledger is the record
    const changes = diffInventory(prevInventory.current, inventory);
    prevInventory.current = inventory;
    if (!changes.length) return;
    const ev = latestActivity.current[0];
    const entries = toEntries(changes, { timestamp: nowIso(), reason: ev?.action ?? "Stock change", ref: ev?.entity ?? "", actor: ev?.actor ?? CURRENT_USER.name }, ledgerSeq.current);
    ledgerSeq.current += changes.length;
    setLedger((prev) => [...entries.reverse(), ...prev].slice(0, 5000));
  }, [inventory]);

  /** Change quantities on an order that has not started picking. Reserved stock is released and the order is re-allocated on release. */
  const modifyOrderLines = React.useCallback(
    (id: string, quantities: number[]): string | null => {
      const o = orders.find((x) => x.id === id);
      if (!o) return "Unknown order.";
      if (!["new", "allocated", "on_hold"].includes(o.status)) return "Orders can only be changed before picking starts. Cancel it instead.";
      if (quantities.length !== o.lines.length || quantities.some((q) => !Number.isInteger(q) || q < 0)) return "Quantities must be whole numbers of zero or more.";
      const lines = o.lines.map((l, i) => ({ ...l, quantity: quantities[i], lot: undefined })).filter((l) => l.quantity > 0);
      if (!lines.length) return "An order needs at least one line. Cancel it instead.";
      if (API_MODE) {
        const sid = apiSession.siteIds.get(o.warehouseId), oid = apiSession.orderIds.get(id);
        const payload = o.lines.map((_, i) => ({ lineId: apiSession.orderLineIds.get(`${id}|${i}`) ?? "", quantity: quantities[i] }));
        if (!sid || !oid || payload.some((p) => !p.lineId)) return "Not connected to the server.";
        void runServer(tr("Order modified"), () => api.modifyOrderLines(sid, oid, payload));
        return null;
      }
      if (o.reservations?.length) setInventory((prev) => applyReservations(prev, o.reservations!, -1));
      setPickTasks((prev) => prev.filter((t) => t.orderId !== id));
      setOrders((prev) => prev.map((x) => (x.id === id ? { ...x, lines, status: "new", reservations: undefined, backorder: undefined } : x)));
      log({ module: "Outbound", action: "Order modified", entity: id, details: tr("{v0} line(s), {v1} units; reservations released, re-allocate to continue", { v0: lines.length, v1: lines.reduce((t, l) => t + l.quantity, 0) }), severity: "warning" });
      return null;
    },
    [orders, log]
  );

  /* ───────── Documents ───────── */
  const addDocument = React.useCallback(
    (file: File, kind: StoredDocument["kind"], ref: string): string | null => {
      const err = validateDocument(file);
      if (err) return err;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(warehouseId);
        if (!sid) return "Not connected to the server.";
        const name = safeFileName(file.name);
        void runServer(tr("{name} uploaded", { name }), async () => {
          const buf = new Uint8Array(await file.arrayBuffer());
          let bin = "";
          for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
          return api.uploadDocument(sid, { name, mime: file.type, kind, ref: ref.trim().slice(0, 40), data: btoa(bin) });
        });
        return null;
      }
      const doc: StoredDocument = { id: `DOC-${String(10000 + documents.length + 1)}`, warehouseId, name: safeFileName(file.name), mime: file.type, size: file.size, kind, ref: ref.trim().slice(0, 40), url: URL.createObjectURL(file), uploadedBy: CURRENT_USER.name, createdAt: nowIso() };
      setDocuments((prev) => [doc, ...prev]);
      log({ module: "System", action: "Document uploaded", entity: doc.id, details: `${doc.kind} · ${doc.name}${doc.ref ? ` · ${doc.ref}` : ""}`, severity: "info" });
      return null;
    },
    [documents.length, warehouseId, log]
  );
  const deleteDocument = React.useCallback(
    (id: string) => {
      const d = documents.find((x) => x.id === id);
      if (!d) return;
      if (API_MODE) {
        const sid = apiSession.documentIds.get(id);
        if (sid) void runServer(tr("{v0} deleted", { v0: d.name }), () => api.deleteDocument(sid));
        return;
      }
      URL.revokeObjectURL(d.url);
      setDocuments((prev) => prev.filter((x) => x.id !== id));
      log({ module: "System", action: "Document deleted", entity: id, details: d.name, severity: "warning" });
    },
    [documents, log]
  );

  /* ───────── Traceability and serials ───────── */
  /** Quarantine every on-hand record of a lot at this site. Returns how many records were held. */
  const recallLot = React.useCallback(
    (lot: string, reason: string): number => {
      const key = lot.trim().toUpperCase();
      const ids = inventory.filter((r) => r.warehouseId === warehouseId && r.lot.toUpperCase() === key && r.total > 0 && r.hold !== "quarantine").map((r) => r.id);
      if (!ids.length) return 0;
      if (API_MODE) {
        const sid = apiSession.siteIds.get(warehouseId);
        if (sid) void runServer(tr("{v0} record{n1:|s} of lot {key} quarantined", { v0: ids.length, n1: ids.length, key }), () => api.recall(sid, lot, reason));
        return ids.length;
      }
      const set = new Set(ids);
      setInventory((prev) => prev.map((x) => (set.has(x.id) ? { ...x, hold: "quarantine", updatedAt: nowIso() } : x)));
      log({ module: "Inventory", action: "Lot recalled", entity: key, details: tr("{v0} record{n1:|s} quarantined{v2}", { v0: ids.length, n1: ids.length, v2: reason ? ` · ${reason}` : "" }), severity: "critical" });
      return ids.length;
    },
    [inventory, warehouseId, log]
  );

  /** Register serial numbers against stock that is on hand. Returns the problems, or none on success. */
  const registerSerials = React.useCallback(
    (productId: string, locationCode: string, lot: string, text: string): string[] => {
      const product = products.find((p) => p.id === productId);
      if (!product) return ["Choose a product."];
      const onHand = inventory.filter((r) => r.warehouseId === warehouseId && r.productId === productId).reduce((t, r) => t + r.total, 0);
      if (!inventory.some((r) => r.warehouseId === warehouseId && r.productId === productId && r.locationCode === locationCode && r.total > 0)) return ["That product has no stock at the chosen location."];
      const { serials: list, errors } = parseSerials(text);
      if (errors.length) return errors;
      if (!list.length) return ["Enter at least one serial number."];
      const taken = new Set(serials.map((u) => u.serial));
      const dup = list.filter((x) => taken.has(x));
      if (dup.length) return dup.map((d) => `${d}: already registered.`);
      const room = serialCapacity(serials, warehouseId, productId, onHand);
      if (list.length > room) return [`Only ${room} more serial${room === 1 ? "" : "s"} can be registered: ${onHand} units on hand.`];
      if (API_MODE) {
        const sid = apiSession.siteIds.get(warehouseId);
        const loc = apiSession.locationIds.get(warehouseId)?.find((l) => l.code === locationCode);
        if (!sid || !loc) return ["Not connected to the server."];
        void runServer(tr("{v0} serial number{n1:|s} registered", { v0: list.length, n1: list.length }), () => api.registerSerials(sid, { productId, locationId: loc.id, lot, text }));
        return [];
      }
      const at = nowIso();
      setSerials((prev) => [...list.map((serial): SerialUnit => ({ serial, warehouseId, productId, sku: product.sku, lot: lot || undefined, locationCode, status: "in_stock", history: [{ at, status: "in_stock", by: CURRENT_USER.name }] })), ...prev]);
      log({ module: "Inventory", action: "Serial numbers registered", entity: product.sku, details: tr("{v0} serial{n1:|s} at {locationCode}", { v0: list.length, n1: list.length, locationCode }), severity: "info" });
      return [];
    },
    [products, inventory, serials, warehouseId, log]
  );
  const setSerialStatus = React.useCallback(
    (serial: string, status: SerialUnit["status"], ref?: string): string | null => {
      const u = serials.find((x) => x.serial === serial);
      if (!u) return "Unknown serial number.";
      if (!canTransition(u.status, status)) return `A ${u.status.replace("_", " ")} unit cannot become ${status.replace("_", " ")}.`;
      if (status === "shipped") {
        const o = orders.find((x) => x.id === ref);
        if (!o) return "Enter the order this unit ships on.";
        if (!["packing", "ready_to_ship", "shipped"].includes(o.status)) return `${o.id} is not ready to ship.`;
        if (!o.lines.some((l) => l.productId === u.productId)) return `${o.id} has no line for ${u.sku}.`;
      }
      if (API_MODE) {
        const sid = apiSession.siteIds.get(u.warehouseId);
        if (!sid) return "Not connected to the server.";
        void runServer(tr("Serial {v0}", { v0: status.replace("_", " ") }), () => api.serialStatus(sid, serial, status, ref));
        return null;
      }
      setSerials((prev) => prev.map((x) => (x.serial === serial ? { ...x, status, orderId: status === "shipped" ? ref : status === "returned" || status === "in_stock" ? undefined : x.orderId, history: [...x.history, { at: nowIso(), status, by: CURRENT_USER.name, ref }] } : x)));
      log({ module: "Inventory", action: `Serial ${status.replace("_", " ")}`, entity: serial, details: `${u.sku}${ref ? ` · ${ref}` : ""}`, severity: status === "scrapped" ? "warning" : "info" });
      return null;
    },
    [serials, orders, log]
  );

  const setRules = React.useCallback(
    (next: WmsRules): string[] => {
      const errs = validateRules(next);
      if (errs.length) return errs;
      if (API_MODE) { void runServer(tr("Warehouse rules saved"), () => api.saveRules(next)); return []; }
      setRulesState(next);
      log({ module: "System", action: "Warehouse rules updated", entity: "Rules", details: tr("Allocation, replenishment, wave, putaway or alert settings changed"), severity: "info" });
      return [];
    },
    [log]
  );

  /* ───────── People ───────── */
  const setEmployeeStatus = React.useCallback(
    (id: string, status: Employee["status"]) => {
      if (API_MODE) {
        const cur = employees.find((e) => e.id === id);
        if (cur) void runServer(tr("Status changed"), () => api.saveMaster("employee", id, { ...cur, status }));
        return;
      }
      setEmployees((prev) => prev.map((e) => (e.id === id ? { ...e, status } : e)));
      const e = employees.find((x) => x.id === id);
      log({ module: "Users", action: "Operator status changed", entity: e?.badge ?? id, details: `${e?.name} → ${status.replace("_", " ")}`, severity: "info" });
    },
    [employees, log]
  );
  const upsertEmployee = React.useCallback(
    (e: Employee) => {
      if (API_MODE) { void runServer(tr("Operator saved"), () => api.saveMaster("employee", e.id, e)); return; }
      setEmployees((prev) => (prev.some((x) => x.id === e.id) ? prev.map((x) => (x.id === e.id ? e : x)) : [e, ...prev]));
      log({ module: "Users", action: "Operator saved", entity: e.badge, details: `${e.name} · ${e.role}`, severity: "info" });
    },
    [log]
  );

  /* ───────── Notifications ───────── */
  const markNotificationRead = React.useCallback((id: string) => setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n))), []);
  const markAllNotificationsRead = React.useCallback(() => setNotifications((prev) => prev.map((n) => ({ ...n, read: true }))), []);
  const dismissNotification = React.useCallback((id: string) => setNotifications((prev) => prev.filter((n) => n.id !== id)), []);

  /* ───────── Warehouse-scoped views ───────── */
  const scoped = React.useMemo(() => {
    const w = <T extends { warehouseId: WarehouseId }>(arr: T[]) => arr.filter((x) => x.warehouseId === warehouseId);
    return {
      inventory: w(inventory),
      locations: w(locations),
      inbound: w(inbound),
      orders: w(orders),
      pickTasks: w(pickTasks),
      transfers: w(transfers),
      adjustments: w(adjustments),
      lpns: w(lpns),
      cycleCounts: w(cycleCounts),
      returns: w(returns),
      documents: w(documents),
      shipments: w(shipments),
      appointments: w(appointments),
      inspections: w(inspections),
      kitBuilds: w(kitBuilds),
      activity: w(activity),
      employees: w(employees),
      zones: zonesFor(seed.zones.filter((z) => z.warehouseId === warehouseId), locations, warehouseId),
      metrics: seed.metrics[warehouseId] ?? [],
    };
  }, [warehouseId, inventory, locations, inbound, orders, pickTasks, transfers, adjustments, lpns, cycleCounts, returns, documents, shipments, appointments, inspections, kitBuilds, activity, employees, seed]);

  return {
    warehouse,
    warehouses,
    warehouseId,
    setWarehouseId,
    all: { products, suppliers, customers, employees, locations, inventory, inbound, orders, pickTasks, transfers, adjustments, cycleCounts, returns, shipments, lpns, activity, metrics: seed.metrics },
    products,
    suppliers,
    customers,
    notifications,
    rules,
    kits,
    serials: serials.filter((x) => x.warehouseId === warehouseId),
    ledger,
    hydrate,
    invoices,
    rateCard,
    ...scoped,
    actions: withPermissions({
      log,
      upsertProduct,
      upsertSupplier,
      upsertCustomer,
      setLocationStatus,
      advanceInbound,
      updateInboundLine,
      createInbound,
      advanceOrder,
      setOrderStatus,
      setOrderPriority,
      createOrder,
      assignTask,
      claimTask,
      setTaskStatus,
      confirmPick,
      createTransfer,
      moveStock,
      setTransferStatus,
      createAdjustment,
      reviewAdjustment,
      createCycleCount,
      startCycleCount,
      recordCount,
      submitCycleCount,
      approveCycleCount,
      requestRecount,
      cancelCycleCount,
      createReturn,
      reviewReturn,
      receiveReturn,
      setInventoryHold,
      quarantineExpired,
      moveLpn,
      splitLpn,
      mergeLpns,
      generateLpns,
      setRules,
      createBackorderOrder,
      createShipment,
      voidShipment,
      scheduleAppointment,
      setAppointmentStatus,
      assignCrossDock,
      createInspection,
      recordInspection,
      buildKit,
      generateInvoice,
      setInvoiceStatus,
      setRateCard,
      importProducts,
      modifyOrderLines,
      recallLot,
      registerSerials,
      setSerialStatus,
      addDocument,
      deleteDocument,
      setEmployeeStatus,
      upsertEmployee,
      markNotificationRead,
      markAllNotificationsRead,
      dismissNotification,
    }),
  };
}

export function WmsStoreProvider({ children }: { children: React.ReactNode }) {
  const value = useStoreValue();
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useWms() {
  const ctx = React.useContext(StoreContext);
  if (!ctx) throw new Error("useWms must be used inside <WmsStoreProvider>");
  return ctx;
}

export { uid, nowIso };
