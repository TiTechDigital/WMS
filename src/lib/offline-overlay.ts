import type { CycleCount, InboundShipment, InventoryRecord, Location, Lpn, Order, PickTask, Product, ReturnOrder, StockAdjustment } from "@/types";
import { toAdjustment, toInbound, toOrder, toReturn } from "@/lib/api-mappers";
import type { QueuedCall } from "@/lib/offline-queue";

/**
 * What the server would show once the queued changes had been sent, worked out on this device.
 * The handheld screens decide what to offer next from the store (the next line to pick, stock left to move, quantities left to receive),
 * so without this a person who scans offline would be shown the same work again. The queue stays the truth: this is only a view,
 * rebuilt from the last server copy plus the queue every time either changes, and never saved.
 */
export interface OverlayIds {
  taskIds: Map<string, string>;
  taskLines: Map<string, string>;
  countIds: Map<string, string>;
  inboundIds: Map<string, string>;
  inboundLineIds: Map<string, string>;
  locationIds: Map<string, { id: string; code: string; type: string }[]>;
  /** Site code to the id the server knows it by. */
  siteIds: Map<string, string>;
  lpnIds: Map<string, string>;
}
export interface OverlayPayload { inventory: InventoryRecord[]; locations: Location[]; orders: Order[]; inbound: InboundShipment[]; counts: CycleCount[]; pickTasks: PickTask[]; products: Product[]; adjustments: StockAdjustment[]; returns: ReturnOrder[]; lpns: Lpn[] }

const keyOf = <V,>(m: Map<string, V>, value: V) => { for (const [k, v] of m) if (v === value) return k; return undefined; };
const idOf = (path: string, seg: string) => new RegExp(`/${seg}/([^/]+)`).exec(path)?.[1];

/** Returns a changed copy of the payload and how many units per `${receipt}|${sku}` the queue has already received. */
export function overlayQueued<P extends OverlayPayload>(base: P, queue: QueuedCall[], ids: OverlayIds, now = new Date().toISOString()): { payload: P; received: Map<string, number> } {
  const received = new Map<string, number>();
  const calls = queue.filter((c) => !c.failed);
  if (!calls.length) return { payload: base, received };
  let inventory = base.inventory, locations = base.locations, orders = base.orders, inbound = base.inbound, counts = base.counts, pickTasks = base.pickTasks, adjustments = base.adjustments, returns = base.returns, lpns = base.lpns;
  const product = (id: string) => base.products.find((p) => p.id === id);
  const wid = (path: string) => { const sid = idOf(path, "sites"); return (sid && keyOf(ids.siteIds, sid)) as Order["warehouseId"] | undefined; };
  const lineRows = (lines: unknown) => ((lines ?? []) as { productId: string; quantity: number }[]).map((l) => ({ productId: l.productId, sku: product(l.productId)?.sku ?? "", name: product(l.productId)?.name ?? "", quantity: l.quantity, expected: l.quantity, received: 0, unitPrice: product(l.productId)?.unitPrice ?? 0 }));
  const where = (id: string) => { for (const list of ids.locationIds.values()) { const l = list.find((x) => x.id === id); if (l) return l; } return undefined; };
  const addStock = (warehouseId: string, productId: string, sku: string, name: string, category: InventoryRecord["category"], locationId: string, lot: string, qty: number, from?: InventoryRecord, extra?: { expiresAt?: string }) => {
    const there = inventory.find((r) => r.locationId === locationId && r.productId === productId && r.lot === lot);
    if (there) { inventory = inventory.map((r) => (r === there ? { ...r, total: r.total + qty, available: r.available + qty, updatedAt: now } : r)); return; }
    const loc = where(locationId);
    inventory = [...inventory, { ...(from ?? ({} as InventoryRecord)), id: `offline:${locationId}:${productId}:${lot}`, warehouseId: warehouseId as InventoryRecord["warehouseId"], productId, sku, productName: name, category, locationId, locationCode: loc?.code ?? from?.locationCode ?? "", lot, expiresAt: extra?.expiresAt ?? from?.expiresAt, hold: undefined, available: qty, reserved: 0, total: qty, status: from?.status ?? "available", updatedAt: now } as InventoryRecord];
  };
  const occupy = (locationId: string, delta: number) => { locations = locations.map((l) => (l.id === locationId ? { ...l, occupied: Math.max(0, l.occupied + delta) } : l)); };

  for (const c of calls) {
    const path = c.path.split("?")[0];
    const body = (c.body ?? {}) as Record<string, unknown>;
    if (/\/pick-tasks\/[^/]+\/confirm$/.test(path)) {
      const sid = idOf(path, "pick-tasks"), num = sid && keyOf(ids.taskIds, sid);
      const lineKey = keyOf(ids.taskLines, String(body.lineId)), idx = lineKey ? Number(lineKey.split("|")[1]) : -1;
      if (!num || idx < 0) continue;
      let finished = false, orderId = "", picked: { sku: string; loc: string; n: number } | null = null;
      pickTasks = pickTasks.map((t) => {
        if (t.id !== num) return t;
        const lines = t.lines.map((l, i) => (i === idx ? { ...l, picked: Math.max(l.picked, Math.min(l.quantity, Number(body.quantity) || 0)) } : l));
        finished = lines.every((l) => l.picked >= l.quantity); orderId = t.orderId; picked = { sku: lines[idx].sku, loc: lines[idx].locationCode, n: lines[idx].picked };
        return { ...t, lines, status: finished ? "completed" : "in_progress", startedAt: t.startedAt ?? now };
      });
      if (orderId && picked) {
        const p = picked as { sku: string; loc: string; n: number };
        orders = orders.map((o) => (o.id !== orderId ? o : { ...o, status: finished ? "packing" : o.status === "allocated" || o.status === "new" ? "picking" : o.status, lines: o.lines.map((l) => (l.sku === p.sku && l.locationCode === p.loc ? { ...l, picked: Math.max(l.picked, p.n) } : l)) }));
      }
    } else if (/\/pick-tasks\/[^/]+\/status$/.test(path)) {
      const sid = idOf(path, "pick-tasks"), num = sid && keyOf(ids.taskIds, sid);
      if (num && typeof body.status === "string") pickTasks = pickTasks.map((t) => (t.id === num ? { ...t, status: body.status as PickTask["status"] } : t));
    } else if (/\/counts\/[^/]+\/record$/.test(path)) {
      const cid = idOf(path, "counts"), num = cid && keyOf(ids.countIds, cid);
      if (num) counts = counts.map((k) => (k.id === num && k.status === "in_progress" ? { ...k, lines: k.lines.map((l) => (l.inventoryId === body.inventoryId ? { ...l, counted: body.counted == null ? undefined : Number(body.counted) } : l)) } : k));
    } else if (/\/counts\/[^/]+\/start$/.test(path)) {
      const cid = idOf(path, "counts"), num = cid && keyOf(ids.countIds, cid);
      if (num) counts = counts.map((k) => (k.id === num && k.status !== "in_progress" ? { ...k, status: "in_progress" } : k));
    } else if (/\/transfers$/.test(path)) {
      const src = inventory.find((r) => r.id === body.inventoryId), qty = Number(body.quantity) || 0;
      if (!src || qty < 1) continue;
      const to = String(body.toLocationId);
      inventory = inventory.map((r) => (r === src ? { ...r, total: r.total - qty, available: r.available - qty, updatedAt: now } : r)).filter((r) => r.total > 0 || r.reserved > 0);
      addStock(src.warehouseId, src.productId, src.sku, src.productName, src.category, to, src.lot, qty, src);
      occupy(src.locationId, -qty); occupy(to, qty);
    } else if (/\/sites\/[^/]+\/orders$/.test(path)) {
      const w = wid(path), number = String(body.number ?? "");
      if (w && number && !orders.some((o) => o.id === number)) orders = [toOrder({ number, customer: body.customer ?? "", status: "new", createdAt: now, lines: lineRows(body.lines) }, w, now), ...orders];
    } else if (/\/sites\/[^/]+\/inbound$/.test(path)) {
      const w = wid(path), number = String(body.number ?? "");
      if (w && number && !inbound.some((o) => o.id === number)) inbound = [toInbound({ number, poNumber: body.poNumber ?? "", supplier: body.supplier ?? "", expectedAt: body.expectedAt, status: "expected", lines: lineRows(body.lines) }, w, now), ...inbound];
    } else if (/\/sites\/[^/]+\/adjustments$/.test(path)) {
      const w = wid(path), rec = inventory.find((r) => r.id === body.inventoryId);
      if (w && rec) adjustments = [toAdjustment({ id: `offline${c.id.replace(/\W/g, "")}`, kind: "adjustment", systemQty: rec.total, delta: Number(body.delta) || 0, reason: body.reason, productId: rec.productId, sku: rec.sku, name: rec.productName, locationCode: rec.locationCode, requestedBy: "", status: "pending", createdAt: now, unitCost: product(rec.productId)?.unitCost ?? 0 }, w), ...adjustments];
    } else if (/\/sites\/[^/]+\/rma$/.test(path)) {
      const w = wid(path), number = String(body.number ?? "");
      if (w && number && !returns.some((o) => o.id === number)) returns = [toReturn({ number, orderNumber: body.orderNumber ?? "", customer: body.customer ?? "", reason: body.reason, status: "requested", createdAt: now, lines: lineRows(body.lines) }, w), ...returns];
    } else if (/\/lpns\/[^/]+\/move$/.test(path)) {
      const sid = idOf(path, "lpns"), num = sid && keyOf(ids.lpnIds, sid), to = where(String(body.locationId));
      if (num && to) lpns = lpns.map((l) => (l.id === num ? { ...l, locationCode: to.code } : l));
    } else if (/\/inbound\/[^/]+\/receive$/.test(path)) {
      const sid = idOf(path, "inbound"), num = sid && keyOf(ids.inboundIds, sid);
      const lines = (body.lines ?? []) as { lineId: string; locationId: string; quantity: number; lot?: string }[];
      const ship = inbound.find((s) => s.id === num);
      if (!num || !ship) continue;
      let next = ship;
      for (const l of lines) {
        const lk = keyOf(ids.inboundLineIds, l.lineId), sku = lk?.split("|")[1];
        const line = next.lines.find((x) => x.sku === sku);
        if (!sku || !line) continue;
        received.set(`${num}|${sku}`, (received.get(`${num}|${sku}`) ?? 0) + l.quantity);
        next = { ...next, lines: next.lines.map((x) => (x === line ? { ...x, received: x.received + l.quantity, lot: l.lot || x.lot } : x)) };
        const proto = inventory.find((r) => r.productId === line.productId);
        addStock(ship.warehouseId, line.productId, line.sku, line.productName, (proto?.category ?? "general") as InventoryRecord["category"], l.locationId, l.lot ?? "", l.quantity, proto);
        occupy(l.locationId, l.quantity);
      }
      if (next.lines.every((x) => x.received >= x.expected)) next = { ...next, status: "completed", completedAt: next.completedAt ?? now };
      inbound = inbound.map((s) => (s.id === num ? next : s));
    }
  }
  return { payload: { ...base, inventory, locations, orders, inbound, counts, pickTasks, adjustments, returns, lpns }, received };
}
