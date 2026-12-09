import { randomUUID } from "node:crypto";
import { arr, call, ensureOk, get, needFields, str, chunk } from "./http.js";
import { ChannelError, type ChannelAdapter, type ChannelContext, type ChannelOrder, type StockResult } from "./types.js";

/** Shopify Admin GraphQL API, with a custom-app access token (scopes: read_orders, read_inventory, write_inventory, read_locations). */
/** Shopify keeps each API version for about a year. This one can be changed per shop with the "apiVersion" setting. */
const DEFAULT_VERSION = "2026-10";
const SHOP = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;
const endpoint = (ctx: ChannelContext) => {
  const shop = String(ctx.config.shop ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (!SHOP.test(shop)) throw new ChannelError("The shop address must look like your-store.myshopify.com.", 422);
  const v = String(ctx.config.apiVersion ?? DEFAULT_VERSION).trim();
  if (!/^\d{4}-\d{2}$/.test(v)) throw new ChannelError("The API version must look like 2026-10.", 422);
  return `https://${shop}/admin/api/${v}/graphql.json`;
};
const shopHost = (ctx: ChannelContext) => new URL(endpoint(ctx)).host;
const tokens = new WeakMap<ChannelContext, Promise<string>>();
/** Apps made in the Dev Dashboard have no permanent token: the client id and secret are exchanged for one that lasts 24 hours. Older custom apps give the token directly. */
function accessToken(ctx: ChannelContext): Promise<string> {
  if (ctx.credentials.accessToken?.trim()) return Promise.resolve(ctx.credentials.accessToken.trim());
  let t = tokens.get(ctx);
  if (!t) {
    t = (async () => {
      const r = await call(ctx.fetch, `https://${shopHost(ctx)}/admin/oauth/access_token`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ grant_type: "client_credentials", client_id: ctx.credentials.clientId, client_secret: ctx.credentials.clientSecret }) });
      ensureOk(r, "getting a Shopify access token");
      const tok = str(get(r.json, "access_token"));
      if (!tok) throw new ChannelError("Shopify did not give an access token. Check that the app is installed on this shop.");
      return tok;
    })();
    tokens.set(ctx, t);
  }
  return t;
}
async function gql(ctx: ChannelContext, query: string, variables: Record<string, unknown> = {}): Promise<unknown> {
  const r = await call(ctx.fetch, endpoint(ctx), { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await accessToken(ctx) }, body: JSON.stringify({ query, variables }) });
  ensureOk(r, "talking to Shopify");
  const errors = arr(get(r.json, "errors"));
  if (errors.length) throw new ChannelError(`Shopify said: ${str(get(errors[0], "message")).slice(0, 200)}`);
  return get(r.json, "data");
}
const ORDERS = `query($q:String!,$after:String,$n:Int!){ orders(first:$n, after:$after, sortKey:UPDATED_AT, query:$q){ pageInfo{ hasNextPage endCursor }
  nodes{ id name createdAt updatedAt email shippingLine{ title } shippingAddress{ name company address1 address2 city provinceCode zip countryCodeV2 phone } lineItems(first:100){ nodes{ sku currentQuantity title } } } } }`;

export const shopify: ChannelAdapter = {
  kind: "shopify", label: "Shopify",
  fields: [
    { key: "shop", label: "Shop address", required: true, placeholder: "your-store.myshopify.com" },
    { key: "clientId", label: "App client ID", secret: true, help: "Dev Dashboard → your app → Settings. Give the app read_orders, read_inventory, write_inventory and read_locations and install it on the shop." },
    { key: "clientSecret", label: "App client secret", secret: true },
    { key: "accessToken", label: "Or: Admin API access token", secret: true, help: "Only for older custom apps that already have a permanent token (shpat_...). Leave empty when you use the client ID and secret." },
    { key: "locationId", label: "Stock location ID (optional)", help: "Which Shopify location receives the stock. Empty uses the location where each product is stocked." },
  ],
  validate(config, credentials) {
    needFields(config, credentials, ["shop"], []);
    if (!credentials.accessToken?.trim() && !(credentials.clientId?.trim() && credentials.clientSecret?.trim())) throw new ChannelError("Enter the app client ID and secret, or an access token.", 422); endpoint({ config, credentials, testMode: false, fetch: undefined as never }); },
  async test(ctx) {
    const d = await gql(ctx, "{ shop { name } }");
    return { ok: true, message: `Connected to ${str(get(d, "shop", "name")) || "your Shopify shop"}.` };
  },
  async fetchOrders(ctx, since, limit) {
    const out: ChannelOrder[] = [];
    let after: string | null = null;
    for (let page = 0; page < 10 && out.length < limit; page++) {
      const d = await gql(ctx, ORDERS, { q: `updated_at:>='${since.toISOString()}' AND financial_status:paid AND fulfillment_status:unfulfilled AND status:open`, after, n: Math.min(50, limit - out.length) });
      for (const o of arr(get(d, "orders", "nodes"))) {
        const a = get(o, "shippingAddress");
        out.push({
          externalId: str(get(o, "id")), number: str(get(o, "name")).replace(/^#/, ""), updatedAt: str(get(o, "updatedAt")), placedAt: str(get(o, "createdAt")), buyer: str(get(a, "name")) || str(get(o, "email")), carrier: str(get(o, "shippingLine", "title")),
          shipTo: a ? { name: str(get(a, "name")) || "Customer", company: str(get(a, "company")) || undefined, street1: str(get(a, "address1")), street2: str(get(a, "address2")) || undefined, city: str(get(a, "city")), postalCode: str(get(a, "zip")), province: str(get(a, "provinceCode")) || undefined, country: str(get(a, "countryCodeV2")), phone: str(get(a, "phone")) || undefined, email: str(get(o, "email")) || undefined } : null,
          lines: arr(get(o, "lineItems", "nodes")).map((l) => ({ sku: str(get(l, "sku")), quantity: Number(get(l, "currentQuantity")) || 0, title: str(get(l, "title")) })).filter((l) => l.quantity > 0),
        });
      }
      if (!get(d, "orders", "pageInfo", "hasNextPage")) break;
      after = str(get(d, "orders", "pageInfo", "endCursor")) || null;
    }
    return out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  },
  async pushStock(ctx, items) {
    const results: StockResult[] = [];
    // The shop may have several locations. Use the one configured; otherwise the location where the product is actually stocked.
    let wanted = String(ctx.config.locationId ?? "").trim();
    if (wanted && !wanted.startsWith("gid://")) wanted = `gid://shopify/Location/${wanted}`;
    for (const batch of chunk(items, 50)) {
      const q = batch.map((i) => `sku:'${i.sku.replace(/['\\]/g, "")}'`).join(" OR ");
      const found = new Map<string, string>();
      const place = new Map<string, string>();
      for (const n of arr(get(await gql(ctx, "query($q:String!){ inventoryItems(first:250, query:$q){ nodes{ id sku inventoryLevels(first:20){ nodes{ location{ id } } } } } }", { q }), "inventoryItems", "nodes"))) {
        const levels = arr(get(n, "inventoryLevels", "nodes")).map((l) => str(get(l, "location", "id"))).filter(Boolean);
        const where = wanted ? (levels.includes(wanted) ? wanted : "") : levels[0] ?? "";
        found.set(str(get(n, "sku")).toLowerCase(), str(get(n, "id")));
        place.set(str(get(n, "sku")).toLowerCase(), where);
      }
      for (const i of batch) if (found.has(i.sku.toLowerCase()) && !place.get(i.sku.toLowerCase())) results.push({ sku: i.sku, ok: false, message: wanted ? "Not stocked at the chosen Shopify location" : "Not stocked at any Shopify location" });
      const known = batch.filter((i) => found.has(i.sku.toLowerCase()) && place.get(i.sku.toLowerCase()));
      for (const i of batch) if (!found.has(i.sku.toLowerCase())) results.push({ sku: i.sku, ok: false, message: "Not found in Shopify" });
      if (!known.length) continue;
      const set = (extra: Record<string, unknown>, skip: Record<string, unknown>, idem: boolean) => gql(ctx, `mutation($input:InventorySetQuantitiesInput!){ inventorySetQuantities(input:$input)${idem ? ` @idempotent(key:"${randomUUID()}")` : ""}{ userErrors{ field message } } }`,
        { input: { name: "available", reason: "correction", ...extra, quantities: known.map((i) => ({ inventoryItemId: found.get(i.sku.toLowerCase()), locationId: place.get(i.sku.toLowerCase()), quantity: i.quantity, ...skip })) } });
      // Newer API versions (2025-04 on) want "changeFromQuantity" (null = do not compare) and have no "ignoreCompareQuantity"; older ones are the other way round. Try the new shape first.
      let d: unknown;
      try { d = await set({}, { changeFromQuantity: null }, true); } catch (e) { if (!/compare|changeFromQuantity|not defined|directive/i.test((e as Error).message)) throw e; d = await set({ ignoreCompareQuantity: true }, {}, false); }
      const errs = arr(get(d, "inventorySetQuantities", "userErrors"));
      for (const i of known) results.push({ sku: i.sku, ok: !errs.length, message: errs.length ? str(get(errs[0], "message")).slice(0, 160) : undefined });
    }
    return results;
  },
};
