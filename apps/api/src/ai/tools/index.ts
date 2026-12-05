import type { ToolDef } from "./registry.js";
import { findProductLocations, getExpiringLots, getInventory, getInventoryAlerts, getPalletDetails, searchProducts } from "./inventory.js";
import { getInboundOrders, getOutboundOrders, getPendingPickTasks, getShipmentStatus, getWarehouseOverview } from "./operations.js";
import { getReplenishmentCandidates, getSlottingSuggestions, getStockMovements, getWarehouseAnalytics, getWaveCandidates } from "./analytics.js";
import { proposePurchaseDraftTool, proposeReplenishmentTool, proposeTransferTool } from "./actions.js";

/** The complete list of what the assistant can do. There is deliberately no tool that runs SQL, confirms a change, or reads anything outside these. */
export const TOOLS: ToolDef[] = [
  searchProducts, getInventory, findProductLocations, getPalletDetails, getInventoryAlerts, getExpiringLots,
  getInboundOrders, getOutboundOrders, getPendingPickTasks, getShipmentStatus, getWarehouseOverview,
  getStockMovements, getWarehouseAnalytics, getReplenishmentCandidates, getSlottingSuggestions, getWaveCandidates,
  proposeTransferTool, proposeReplenishmentTool, proposePurchaseDraftTool,
] as ToolDef[];
export const toolByName = new Map(TOOLS.map((t) => [t.name, t]));
