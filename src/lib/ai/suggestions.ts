import { moduleOfPath } from "@/lib/domain/modules";

const BY_MODULE: Record<string, string[]> = {
  dashboard: ["What is happening in my warehouse right now?", "Which orders are blocked?", "What bottlenecks should we investigate?"],
  inventory: ["Which products are below their reorder threshold?", "Which lots have expired or expire soon?", "Which products have been inactive for 90 days?"],
  products: ["Which products are below their reorder threshold?", "What were our most moved products this week?", "Which products should be replenished?"],
  locations: ["Which locations have the highest utilization?", "Which items should be moved closer to picking areas?", "Which locations are blocked or unavailable?"],
  inbound: ["What inbound deliveries are expected?", "Which inbound deliveries are overdue?", "Which products should I reorder?"],
  orders: ["Which orders are still pending?", "Which orders are blocked and why?", "Which orders could be grouped into a picking wave?"],
  outbound: ["Which orders are still pending?", "Which orders are blocked and why?", "Which shipments have not been dispatched?"],
  picking: ["Which picking tasks are incomplete?", "Which orders could be grouped into a picking wave?", "Which pick tasks have waited longest?"],
  shipping: ["Which shipments have not been dispatched?", "Which picked orders have no label yet?", "What shipped this week?"],
  lpns: ["Which pallets contain this product?", "Which pallets hold expiring stock?"],
  transfers: ["Which products should be replenished?", "Prepare a replenishment for the products below minimum"],
  planning: ["Which products should be replenished?", "Which orders could be grouped into a picking wave?", "What operational bottlenecks should we investigate?"],
  analytics: ["Compare this month's activity with last month", "What were our most moved products this week?", "Show inventory discrepancies"],
  "cycle-counts": ["Show inventory discrepancies", "Which locations had count differences?"],
  ledger: ["What were the latest stock movements?", "Which products moved most this week?"],
  reports: ["Compare this month's activity with last month", "Which products have been inactive for 90 days?"],
};
const FALLBACK = ["What is happening in my warehouse?", "Which products are below their reorder threshold?", "Which orders are pending?"];

const ENTITY: Record<string, string[]> = {
  product: ["Where is this product stored?", "How many units are available?", "Which pallets contain this SKU?", "Does it need replenishing?"],
  order: ["Is this order blocked, and why?", "Where are the items for this order?", "Has this order been shipped?"],
  pallet: ["What is on this pallet?", "When does this pallet's stock expire?"],
  location: ["What is stored in this location?", "How full is this location?"],
  inbound: ["What is still expected on this delivery?", "Is this delivery overdue?"],
  shipment: ["What is the status of this shipment?"],
};

/** Questions that fit where the person is: the thing they have open first, then the screen's own. */
export function suggestionsFor(pathname: string, entityKind: string | null): string[] {
  const m = moduleOfPath(pathname);
  const base = (m && BY_MODULE[m]) || FALLBACK;
  return [...(entityKind ? (ENTITY[entityKind] ?? []).slice(0, 3) : []), ...base].slice(0, 4);
}

const TOOL_LABEL: Record<string, string> = {
  search_products: "Searching products", get_inventory: "Checking stock", find_product_locations: "Finding locations", get_pallet_details: "Looking up pallets",
  get_inventory_alerts: "Checking stock alerts", get_expiring_lots: "Checking expiry dates", get_inbound_orders: "Reading inbound deliveries", get_outbound_orders: "Reading orders",
  get_pending_pick_tasks: "Reading pick tasks", get_shipment_status: "Checking shipments", get_warehouse_overview: "Reading the warehouse overview", get_stock_movements: "Reading the stock ledger",
  get_warehouse_analytics: "Calculating analytics", get_replenishment_candidates: "Working out replenishment", get_slotting_suggestions: "Analysing slotting", get_wave_candidates: "Grouping orders into waves",
  propose_transfer: "Preparing a transfer", propose_replenishment: "Preparing a replenishment", propose_purchase_draft: "Preparing a purchase draft",
};
export const toolLabel = (name: string) => TOOL_LABEL[name] ?? "Looking it up";
