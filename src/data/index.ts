/**
 * Mock dataset entry point.
 *
 * Everything here is generated deterministically from seeded PRNGs, so the same data is
 * produced on the server and in the browser. When a backend is introduced, replace the
 * `seed` consumers in `src/store/wms-store.tsx` with calls to `src/services/*`.
 */
import { generateCustomers, generateSuppliers, supplierIdsByBrand, supplierIdsByCategory } from "./partners";
import { generateProducts } from "./catalog";
import { generateEmployees } from "./people";
import { generateWarehouseStock, generateZones } from "./warehouse";
import { generateAdjustments, generateCycleCounts, generateInbound, generateOrders, generatePickTasks, generateReturns, generateTransfers } from "./operations";
import { buildLpns } from "@/lib/domain/lpn";
import { generateActivity, generateMetrics, generateNotifications } from "./activity";

function buildSeed() {
  const suppliers = generateSuppliers();
  const customers = generateCustomers();
  const products = generateProducts(supplierIdsByCategory(suppliers), supplierIdsByBrand(suppliers));
  const employees = generateEmployees();
  const zones = generateZones();
  const generated = generateWarehouseStock(products);
  const locations = generated.locations;
  // A few records sit on hold so allocation and the stock-status screen have something realistic to show.
  const HOLDS = ["qc_hold", "quarantine", "damaged"] as const;
  const inventory = generated.inventory.map((r, i) => (r.total > 0 && i % 37 === 11 ? { ...r, hold: HOLDS[i % 3] } : r));
  const lpns = buildLpns(inventory, locations, products);
  const inboundRaw = generateInbound(products, suppliers, inventory);
  const ordersRaw = generateOrders(products, customers, inventory);
  // Give historical documents the lot they would have carried, so lot traceability has real links to follow.
  const lotsBy = new Map<string, string[]>();
  for (const r of inventory) if (r.total > 0) lotsBy.set(`${r.warehouseId}|${r.productId}`, [...(lotsBy.get(`${r.warehouseId}|${r.productId}`) ?? []), r.lot]);
  const hash = (s: string) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const pickLot = (wh: string, productId: string, key: string) => {
    const l = lotsBy.get(`${wh}|${productId}`);
    return l?.length ? l[hash(key) % l.length] : undefined;
  };
  const inbound = inboundRaw.map((s) => ({ ...s, lines: s.lines.map((l) => (s.status === "completed" || s.status === "putaway" ? { ...l, lot: pickLot(s.warehouseId, l.productId, s.id + l.sku) } : l)) }));
  const orders = ordersRaw.map((o) => ({ ...o, lines: o.lines.map((l) => (["picking", "packing", "ready_to_ship", "shipped", "delivered"].includes(o.status) && !l.lot ? { ...l, lot: pickLot(o.warehouseId, l.productId, o.id + l.sku) } : l)) }));
  const pickTasks = generatePickTasks(orders, employees, products);
  const transfers = generateTransfers(inventory, employees);
  const adjustments = generateAdjustments(inventory, products, employees);
  const cycleCounts = generateCycleCounts(inventory, products, employees);
  const returns = generateReturns(orders);
  const activity = generateActivity({ employees, inbound, orders, transfers, adjustments, inventory });
  const metrics = generateMetrics();
  const notifications = generateNotifications();
  return { suppliers, customers, products, employees, zones, locations, inventory, inbound, orders, pickTasks, transfers, adjustments, cycleCounts, returns, lpns, activity, metrics, notifications };
}

export type Seed = ReturnType<typeof buildSeed>;

let cached: Seed | null = null;
export function getSeed(): Seed {
  if (!cached) cached = buildSeed();
  return cached;
}
