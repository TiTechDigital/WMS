import { z } from "zod";
import { defineTool } from "./registry.js";
import { proposePurchaseDraft, proposeTransfer } from "../actions.js";

const Items = z.array(z.object({ sku: z.string().trim().min(1).max(40), quantity: z.number().int().min(1).max(1_000_000) })).min(1).max(20);
const Site = z.string().trim().max(40).optional().describe("Warehouse code. Needed when the person works in more than one.");
const NOTE = "This only PREPARES a proposal. Nothing changes until the person reviews the card shown to them and sends it on, and then an Admin approves it (an Admin's own request needs only their confirmation). You cannot confirm or approve anything yourself; tell the person to review it.";

const ack = (r: { id: string; summary: string; kind: string }) => ({
  data: { proposalId: r.id, status: "awaiting_user_confirmation", summary: r.summary, note: NOTE },
  action: { id: r.id, kind: r.kind, summary: r.summary },
});

export const proposeTransferTool = defineTool({
  name: "propose_transfer",
  description: `Prepare a stock transfer request between two locations of one warehouse. ${NOTE}`,
  schema: z.object({ site: Site, fromLocation: z.string().trim().min(1).max(40), toLocation: z.string().trim().min(1).max(40), items: Items, reason: z.string().trim().max(200).optional() }),
  modules: ["transfers", "inventory"], permission: "transfer.create",
  run: async (ctx, a) => ack(await proposeTransfer(ctx, "transfer", a)),
});

export const proposeReplenishmentTool = defineTool({
  name: "propose_replenishment",
  description: `Prepare a replenishment request: move stock from a reserve location to a pick location. Use the suggestions from get_replenishment_candidates. ${NOTE}`,
  schema: z.object({ site: Site, fromLocation: z.string().trim().min(1).max(40), toLocation: z.string().trim().min(1).max(40), items: Items, reason: z.string().trim().max(200).optional() }),
  modules: ["transfers", "planning"], permission: "transfer.create",
  run: async (ctx, a) => ack(await proposeTransfer(ctx, "replenishment", a)),
});

export const proposePurchaseDraftTool = defineTool({
  name: "propose_purchase_draft",
  description: `Prepare a DRAFT purchase order for products that need restocking. It is saved as a draft for review; nothing is sent to a supplier. ${NOTE}`,
  schema: z.object({ site: Site, supplier: z.string().trim().max(120).optional(), note: z.string().trim().max(300).optional(), items: Items }),
  modules: ["inbound", "planning", "suppliers"], permission: "plan.release",
  run: async (ctx, a) => ack(await proposePurchaseDraft(ctx, a)),
});
