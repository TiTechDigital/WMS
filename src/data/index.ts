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
  const inbound = generateInbound(products, suppliers, inventory);
  const orders = generateOrders(products, customers, inventory);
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
