/**
 * The tools Claude sees. Each tool is one action of the web app: it runs the same route handler, as the signed-in person, so the role checks,
 * company isolation, device rules, second-factor rules and audit entries are the app's own. There is no catch-all "call any endpoint" tool.
 *
 * A tool names its permission so a role only sees the tools it may use; the handler still checks on every call.
 * GET = a read (readOnlyHint). Everything else changes data (destructiveHint), and Claude asks the person to approve each call.
 */
import type { Permission } from "@/lib/domain/permissions";

export type ParamType = "string" | "uuid" | "integer" | "number" | "boolean" | "object" | "array";
export interface Param { in: "path" | "query" | "body"; type: ParamType; description: string; required?: boolean; enum?: readonly string[]; min?: number; max?: number; items?: { type: ParamType } & Record<string, unknown>; }
export interface ToolDef {
  name: string; title: string; description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string;
  perm?: Permission; params?: Record<string, Param>;
  /** Tools generated from the route handlers (tools-auto.ts): the inputs are read from the handler's own schema. */
  auto?: { pathParams: string[]; query: Shape; body: Shape; bodyUnparsed: boolean };
}
export type Shape = { properties: Record<string, Record<string, unknown>>; required: string[] } | null;

const siteId: Param = { in: "path", type: "uuid", required: true, description: "The site (warehouse) id." };
const id = (what: string): Param => ({ in: "path", type: "uuid", required: true, description: `The ${what} id.` });
const q = (type: ParamType, description: string, extra: Partial<Param> = {}): Param => ({ in: "query", type, description, ...extra });
const b = (type: ParamType, description: string, extra: Partial<Param> = {}): Param => ({ in: "body", type, description, ...extra });

export const MANUAL_TOOLS: ToolDef[] = [
  // ---- orientation
  { name: "list_sites", title: "List sites", description: "Lists the warehouses (sites) this person can work in, with their ids and codes.", method: "GET", path: "/sites" },
  { name: "list_products", title: "List products", description: "Lists products (SKU, name, barcode data) of the company.", method: "GET", path: "/products" },
  { name: "list_locations", title: "List locations", description: "Lists the storage locations of one site with their type and status.", method: "GET", path: "/sites/:siteId/locations", params: { siteId } },

  // ---- stock
  { name: "get_inventory", title: "Get inventory", description: "Stock of one site: product, location, lot, expiry, quantity and holds.", method: "GET", path: "/sites/:siteId/inventory", params: { siteId } },
  { name: "get_stock_ledger", title: "Get stock ledger", description: "The history of stock movements at one site: who moved what, when and why.", method: "GET", path: "/sites/:siteId/ledger", params: { siteId } },
  { name: "create_product", title: "Create product", description: "Creates a product with a SKU and a name.", method: "POST", path: "/products", perm: "catalog.edit",
    params: { sku: b("string", "Unique SKU, up to 40 characters.", { required: true }), name: b("string", "Product name.", { required: true }) } },
  { name: "transfer_stock", title: "Move stock between locations", description: "Moves a quantity of one stock record to another location of the same site. Stock on hold cannot be moved.", method: "POST", path: "/sites/:siteId/transfers", perm: "transfer.create",
    params: { siteId, inventoryId: b("uuid", "The stock record to move from.", { required: true }), toLocationId: b("uuid", "The destination location id.", { required: true }),
      quantity: b("integer", "Units to move, 1 or more.", { required: true, min: 1 }), idempotencyKey: b("string", "A unique text (8-80 characters) so a repeated call does not move twice.") } },
  { name: "set_stock_hold", title: "Hold or release stock", description: "Puts a stock record on hold (quarantine, QC hold, damaged, expired) or releases it. A reason is required.", method: "POST", path: "/sites/:siteId/inventory/:id/hold", perm: "stock.hold",
    params: { siteId, id: id("stock record"), hold: b("string", "The hold to apply, or null to release.", { enum: ["quarantine", "qc_hold", "damaged", "expired"] }), reason: b("string", "Why, up to 200 characters.", { required: true }) } },

  // ---- orders
  { name: "list_orders", title: "List orders", description: "Outbound orders of one site, newest first. Filter by status or by the start of the order number or customer.", method: "GET", path: "/sites/:siteId/orders",
    params: { siteId, status: q("string", "Filter: open, new, allocated, picked, shipped or cancelled.", { enum: ["open", "new", "allocated", "picked", "shipped", "cancelled"] }), q: q("string", "Start of the order number or customer name."), limit: q("integer", "Rows to return, 1-500.", { min: 1, max: 500 }), before: q("string", "The nextBefore value of the previous page.") } },

  { name: "create_order", title: "Create outbound order", description: "Creates an outbound order for one site with its lines (product id and quantity). The order starts as new; allocate it to reserve stock.", method: "POST", path: "/sites/:siteId/orders", perm: "order.release",
    params: { siteId, number: b("string", "Order number, unique, up to 40 characters.", { required: true }), customer: b("string", "Customer name, up to 120 characters."),
      lines: b("array", "Order lines: each { productId (uuid), quantity (integer 1-1000000) }.", { required: true, items: { type: "object" } }),
      shipTo: b("object", "Delivery address: name, street1, city, postalCode, country (2 letters); optional company, street2, province, phone, email."), carrier: b("string", "Carrier name, up to 60 characters.") } },
  { name: "allocate_order", title: "Allocate order stock", description: "Reserves stock for a new order, so it can be picked.", method: "POST", path: "/sites/:siteId/orders/:id/allocate", perm: "order.release", params: { siteId, id: id("order") } },
  { name: "pick_order", title: "Mark order picked", description: "Marks an allocated order as picked and moves its reserved stock out of the pick locations.", method: "POST", path: "/sites/:siteId/orders/:id/pick", perm: "pick.execute", params: { siteId, id: id("order") } },
  { name: "ship_order", title: "Ship order", description: "Ships a picked order and posts the stock leaving the warehouse.", method: "POST", path: "/sites/:siteId/orders/:id/ship", perm: "ship.label", params: { siteId, id: id("order") } },
  { name: "set_order_priority", title: "Set order priority", description: "Changes how urgent an order is.", method: "POST", path: "/sites/:siteId/orders/:id/priority", perm: "order.release",
    params: { siteId, id: id("order"), priority: b("string", "The new priority.", { required: true, enum: ["low", "normal", "high", "urgent"] }) } },
  { name: "change_order_lines", title: "Change order line quantities", description: "Changes the quantity of existing order lines (0 removes a line). Only while the order can still change.", method: "POST", path: "/sites/:siteId/orders/:id/lines", perm: "order.release",
    params: { siteId, id: id("order"), lines: b("array", "Each { lineId (uuid), quantity (integer 0-1000000) }.", { required: true, items: { type: "object" } }) } },
  { name: "cancel_order", title: "Cancel order", description: "Cancels an order that has not shipped and releases its reserved stock.", method: "POST", path: "/sites/:siteId/orders/:id/cancel", perm: "order.release", params: { siteId, id: id("order") } },
  { name: "set_order_ship_to", title: "Set order delivery address", description: "Replaces the delivery address of an order.", method: "PUT", path: "/sites/:siteId/orders/:id/ship-to", perm: "ship.label",
    params: { siteId, id: id("order"), name: b("string", "Recipient name.", { required: true }), company: b("string", "Company."), street1: b("string", "Street and number.", { required: true }), street2: b("string", "Second address line."),
      city: b("string", "City.", { required: true }), postalCode: b("string", "Postal code.", { required: true }), province: b("string", "Province or state."), country: b("string", "2-letter country code, e.g. IT, AL.", { required: true }),
      phone: b("string", "Phone."), email: b("string", "Email.") } },

  // Asks only for what a price needs: the delivery address is already on the order, so the recipient's details are never asked for here.
  { name: "get_carrier_rates", title: "Compare carrier prices", description: "Compares live prices from the connected carriers for an allocated or picked order, using the delivery address already saved on the order.", method: "POST", path: "/sites/:siteId/carriers/rates", perm: "ship.label",
    params: { siteId, orderId: b("uuid", "The order to ship.", { required: true }),
      parcels: b("array", "The parcels to price, 1 to 100: weight in kg and, if known, size in cm.", { required: true, items: { type: "object", required: ["weightKg"], additionalProperties: false, properties: {
        weightKg: { type: "number", minimum: 0.01, maximum: 1000 }, lengthCm: { type: "number", minimum: 1, maximum: 400 }, widthCm: { type: "number", minimum: 1, maximum: 400 }, heightCm: { type: "number", minimum: 1, maximum: 400 } } } }) } },

  // ---- inbound
  { name: "list_inbound_orders", title: "List inbound orders", description: "Expected deliveries (ASNs) of one site and their status.", method: "GET", path: "/sites/:siteId/inbound", params: { siteId } },
  { name: "create_inbound_order", title: "Announce inbound delivery", description: "Creates an expected delivery (ASN) with its lines, to receive against later.", method: "POST", path: "/sites/:siteId/inbound", perm: "inbound.receive",
    params: { siteId, number: b("string", "ASN number, unique, up to 40 characters.", { required: true }), poNumber: b("string", "Purchase order number."), supplier: b("string", "Supplier name."),
      expectedAt: b("string", "Expected date and time (ISO 8601)."), lines: b("array", "Each { productId (uuid), quantity (integer 1-1000000) }.", { required: true, items: { type: "object" } }) } },
  { name: "receive_inbound_lines", title: "Receive inbound goods", description: "Posts received quantities against an inbound order into stock, per line and location. Receiving more than 10% over the expected quantity is refused.", method: "POST", path: "/sites/:siteId/inbound/:id/receive", perm: "inbound.receive",
    params: { siteId, id: id("inbound order"), idempotencyKey: b("string", "A unique text (8-80 characters); repeating the call with it does not receive twice.", { required: true }),
      lines: b("array", "Each { lineId (uuid), locationId (uuid), quantity (integer), lot (text, optional), expiresAt (date, optional) }.", { required: true, items: { type: "object" } }) } },

  // ---- counts
  { name: "list_cycle_counts", title: "List cycle counts", description: "Cycle count sheets of one site and their status.", method: "GET", path: "/sites/:siteId/counts", params: { siteId } },
  { name: "create_cycle_count", title: "Create cycle count", description: "Creates a blind count sheet for chosen stock records.", method: "POST", path: "/sites/:siteId/counts", perm: "count.manage",
    params: { siteId, number: b("string", "Sheet number, unique.", { required: true }), name: b("string", "Sheet name.", { required: true }), scope: b("string", "Scope label, e.g. Zone A."), scheduledFor: b("string", "Date (ISO 8601)."),
      inventoryIds: b("array", "Stock record ids to count, 1 to 2000.", { required: true, items: { type: "string" } }) } },
  { name: "start_cycle_count", title: "Start cycle count", description: "Starts a scheduled count sheet.", method: "POST", path: "/sites/:siteId/counts/:id/start", perm: "inventory.adjust", params: { siteId, id: id("count sheet") } },
  { name: "record_count_line", title: "Record counted quantity", description: "Records the counted quantity of one line of a count in progress (null clears it).", method: "POST", path: "/sites/:siteId/counts/:id/record", perm: "inventory.adjust",
    params: { siteId, id: id("count sheet"), inventoryId: b("uuid", "The stock record being counted.", { required: true }), counted: b("integer", "The quantity found, 0 or more.", { min: 0 }) } },
  { name: "submit_cycle_count", title: "Submit cycle count", description: "Submits a count in progress. With differences it goes to review; without, it completes.", method: "POST", path: "/sites/:siteId/counts/:id/submit", perm: "inventory.adjust", params: { siteId, id: id("count sheet") } },
  { name: "approve_cycle_count", title: "Approve count differences", description: "Approves a count in review and posts the corrections to stock. The person who counted cannot approve it.", method: "POST", path: "/sites/:siteId/counts/:id/approve", perm: "count.approve", params: { siteId, id: id("count sheet") } },
  { name: "recount_cycle_count", title: "Ask for a recount", description: "Sends the lines with differences back for counting again.", method: "POST", path: "/sites/:siteId/counts/:id/recount", perm: "count.approve", params: { siteId, id: id("count sheet") } },
  { name: "cancel_cycle_count", title: "Cancel cycle count", description: "Cancels a count that has not been approved.", method: "POST", path: "/sites/:siteId/counts/:id/cancel", perm: "count.manage", params: { siteId, id: id("count sheet") } },

  // ---- people, API keys, devices (the owner decided these may be done from Claude; the app's second-factor re-check still applies to each)
  { name: "list_users", title: "List users", description: "The people of the company: name, email, role, sites, active or not.", method: "GET", path: "/users", perm: "users.manage" },
  { name: "create_user", title: "Create user and send invitation", description: "Creates an account and emails the person an invitation link to choose their password. No password is set or shown. Needs a fresh two-step code for people who use one.", method: "POST", path: "/users", perm: "users.manage",
    params: { email: b("string", "Email address.", { required: true }), name: b("string", "Full name.", { required: true }), role: b("string", "The role.", { required: true, enum: ["Viewer", "Operator", "Supervisor", "Manager", "Admin"] }),
      siteIds: b("array", "Site ids the person may work in, at least one.", { required: true, items: { type: "string" } }), extraModules: b("array", "Extra screens to allow, optional.", { items: { type: "string" } }), hiddenModules: b("array", "Screens to hide, optional.", { items: { type: "string" } }) } },
  { name: "update_user", title: "Update user", description: "Changes a person's name, role, sites, screens, or switches the account on or off.", method: "PATCH", path: "/users/:id", perm: "users.manage",
    params: { id: id("user"), name: b("string", "Full name."), role: b("string", "The role.", { enum: ["Viewer", "Operator", "Supervisor", "Manager", "Admin"] }), siteIds: b("array", "Site ids.", { items: { type: "string" } }),
      extraModules: b("array", "Extra screens.", { items: { type: "string" } }), hiddenModules: b("array", "Hidden screens.", { items: { type: "string" } }), active: b("boolean", "false switches the account off and ends its sessions.") } },
  { name: "resend_invitation", title: "Resend invitation", description: "Emails a person a new link to choose their password.", method: "POST", path: "/users/:id/invite", perm: "users.manage", params: { id: id("user") } },
  { name: "list_api_keys", title: "List API keys", description: "The company's API keys (prefix, scopes, expiry, last use). Secrets are never shown again.", method: "GET", path: "/api-keys", perm: "settings.edit" },
  { name: "create_api_key", title: "Create API key", description: "Creates an API key for integrations. The secret is returned once, in the answer, and is not shown again. Needs a fresh two-step code for people who use one.", method: "POST", path: "/api-keys", perm: "settings.edit",
    params: { name: b("string", "A name for the key.", { required: true }), scopes: b("array", "Scopes, from: products:read, products:write, stock:read, orders:read, orders:write, inbound:read, inbound:write, shipments:read, webhooks:manage, edi:read, edi:write.", { required: true, items: { type: "string" } }),
      siteId: b("uuid", "Limit the key to one site (optional)."), expiresAt: b("string", "Expiry date in the future (ISO 8601, optional).") } },
  { name: "revoke_api_key", title: "Revoke API key", description: "Switches an API key off for good.", method: "POST", path: "/api-keys/:id/revoke", perm: "settings.edit", params: { id: id("API key") } },
  { name: "list_devices", title: "List devices", description: "Handhelds, printers and print agents of the company.", method: "GET", path: "/devices", perm: "settings.edit" },
  { name: "create_device", title: "Add a device", description: "Adds a handheld, printer or print agent. A handheld or agent gets a one-time enrolment code in the answer, shown once in the answer. Needs a fresh two-step code for people who use one.", method: "POST", path: "/devices", perm: "settings.edit",
    params: { kind: b("string", "The kind of device.", { required: true, enum: ["handheld", "printer", "agent"] }), name: b("string", "A name.", { required: true }), siteId: b("uuid", "The site (optional)."), agentId: b("uuid", "The print agent it prints through (optional)."),
      host: b("string", "For a printer: its local network address, e.g. 192.168.1.50."), port: b("integer", "For a printer: the port.", { min: 1, max: 65535 }) } },
  { name: "reissue_device_enrollment", title: "New enrolment code for a device", description: "Issues a new one-time enrolment code and signs the device out. The code is shown once in the answer.", method: "POST", path: "/devices/:id/enrollment", perm: "settings.edit", params: { id: id("device") } },

  // ---- adjustments and returns
  { name: "list_stock_adjustments", title: "List stock adjustments", description: "Stock adjustment requests of one site and their status.", method: "GET", path: "/sites/:siteId/adjustments", params: { siteId } },
  { name: "request_stock_adjustment", title: "Request stock adjustment", description: "Requests a change of stock quantity, either a +/- difference or a counted quantity, with a reason. It may need approval before stock changes.", method: "POST", path: "/sites/:siteId/adjustments", perm: "inventory.adjust",
    params: { siteId, kind: b("string", "adjustment (a +/- delta) or count (the quantity found).", { required: true, enum: ["adjustment", "count"] }), inventoryId: b("uuid", "The stock record.", { required: true }),
      delta: b("integer", "For kind=adjustment: the change, not 0."), countedQty: b("integer", "For kind=count: the quantity found, 0 or more.", { min: 0 }), reason: b("string", "Why, 3-200 characters.", { required: true }) } },
  { name: "approve_stock_adjustment", title: "Approve stock adjustment", description: "Approves a pending adjustment request and posts it to stock. The requester cannot approve their own.", method: "POST", path: "/sites/:siteId/adjustments/:id/approve", params: { siteId, id: id("adjustment request") } },
  { name: "reject_stock_adjustment", title: "Reject stock adjustment", description: "Rejects a pending adjustment request.", method: "POST", path: "/sites/:siteId/adjustments/:id/reject", params: { siteId, id: id("adjustment request") } },
  { name: "process_return", title: "Process a customer return", description: "Receives returned goods and decides what happens to them: restock, damaged or quarantine.", method: "POST", path: "/sites/:siteId/returns", perm: "returns.process",
    params: { siteId, productId: b("uuid", "The returned product.", { required: true }), locationId: b("uuid", "Where the goods are put.", { required: true }), quantity: b("integer", "Units, 1 or more.", { required: true, min: 1 }),
      lot: b("string", "Lot, if any."), orderNumber: b("string", "The original order number."), disposition: b("string", "What to do with them.", { required: true, enum: ["restock", "damaged", "quarantine"] }),
      idempotencyKey: b("string", "A unique text (8-80 characters) so a repeated call does not receive twice.", { required: true }) } },
];

import { autoTools } from "./tools-auto.js";
export const TOOLS: ToolDef[] = [...MANUAL_TOOLS, ...autoTools(new Set(MANUAL_TOOLS.map((t) => `${t.method} ${t.path}`)))];
export const toolByName = (n: string) => TOOLS.find((t) => t.name === n);

/**
 * Tools that create access or hand out a one-time secret (a new account, an API key, a device enrolment code, an EDI partner with credentials).
 * OpenAI's review holds them back ("needs further review before it can be published"), so ChatGPT does not get them for now; Claude keeps them,
 * with the same two-step re-check as the web app. Remove a name from this list once OpenAI approves the tool.
 */
export const HIDDEN_FROM_CHATGPT = new Set(["create_user", "create_api_key", "create_device", "create_edi_partner", "reissue_device_enrollment"]);
/** Return addresses that belong to ChatGPT: the connector is then served without HIDDEN_FROM_CHATGPT. */
export const isChatGptClient = (redirectUris: string[]) =>
  redirectUris.some((u) => { try { const h = new URL(u).hostname.toLowerCase(); return h === "chatgpt.com" || h.endsWith(".chatgpt.com") || h === "openai.com" || h.endsWith(".openai.com"); } catch { return false; } });

/** Fields that hold a password or key for another service. They are never taken through the connector: people type them into the Stokka web app. */
export const SECRET_FIELDS = new Set(["password", "privateKey", "ourKey", "credentials"]);
/** Tools that cannot do anything useful without those secrets: the connector hands the person a link to the web app instead. */
export const WEB_APP_ONLY = new Set(["create_carrier_account", "create_channel_account"]);
const HANDOFF = " Passwords and keys for the other service are never entered here: they are typed in the Stokka web app (Settings).";
const hasSecretField = (t: ToolDef) => Boolean(t.auto ? [t.auto.query, t.auto.body].some((sh) => sh && Object.keys(sh.properties).some((k) => SECRET_FIELDS.has(k))) : Object.keys(t.params ?? {}).some((k) => SECRET_FIELDS.has(k)));
export const toolDescription = (t: ToolDef) => (hasSecretField(t) ? t.description + HANDOFF : t.description);

/** The JSON Schema Claude gets for a tool's input. */
export function inputSchema(t: ToolDef) {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  if (t.auto) {
    for (const p of t.auto.pathParams) {
      properties[p] = { type: "string", description: p === "siteId" ? "The site (warehouse) id." : `The ${p} value.` };
      required.push(p);
    }
    for (const shape of [t.auto.query, t.auto.body]) {
      if (!shape) continue;
      for (const [k, v] of Object.entries(shape.properties)) if (!(k in properties) && !SECRET_FIELDS.has(k)) properties[k] = v;
      for (const r of shape.required) if (!required.includes(r) && !SECRET_FIELDS.has(r)) required.push(r);
    }
    if (t.auto.bodyUnparsed) properties.body = { type: "object", description: "The fields of the request as an object (see the tool description; the app answers with what is missing)." };
    return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
  }
  for (const [name, p] of Object.entries(t.params ?? {})) {
    if (SECRET_FIELDS.has(name)) continue;
    const base: Record<string, unknown> = { description: p.description };
    if (p.type === "uuid") Object.assign(base, { type: "string", format: "uuid" });
    else if (p.type === "array") Object.assign(base, { type: "array", items: p.items ?? {} });
    else base.type = p.type;
    if (p.enum) base.enum = [...p.enum];
    if (p.min !== undefined) base.minimum = p.min;
    if (p.max !== undefined) base.maximum = p.max;
    properties[name] = base;
    if (p.required) required.push(name);
  }
  return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

/**
 * Tools whose call reaches something outside Stokka's own database: a carrier, a sales channel, an EDI partner, a webhook
 * receiver, a printer, a linked TiTechERP, or an email to a person. Everything else only reads or changes Stokka's own data.
 */
const OPEN_WORLD = new Set([
  "ship_order", "create_user", "resend_invitation",
  "test_automation_endpoint", "replay_automation_delivery",
  "test_carrier_account", "get_carrier_rates", "find_pickup_points", "buy_carrier_label", "refresh_tracking", "void_shipment", "email_tracking_link",
  "test_channel_account", "sync_channel_account",
  "print_zpl_label", "send_device_command",
  "sync_edi_partner", "test_edi_partner", "submit_edi_message", "retry_edi_message",
  "create_titecherp_connection",
]);

/** Every tool states all three hints, as ChatGPT's review requires. Reads are never destructive. Any change is flagged destructive so the person is asked to approve it. */
export function annotations(t: ToolDef) {
  const openWorldHint = OPEN_WORLD.has(t.name);
  return t.method === "GET"
    ? { title: t.title, readOnlyHint: true, destructiveHint: false, openWorldHint }
    : { title: t.title, readOnlyHint: false, destructiveHint: true, openWorldHint };
}
