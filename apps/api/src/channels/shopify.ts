import { arr, call, ensureOk, get, needFields, str, chunk } from "./http.js";
import { ChannelError, type ChannelAdapter, type ChannelContext, type ChannelOrder, type StockResult } from "./types.js";

/** Shopify Admin GraphQL API, with a custom-app access token (scopes: read_orders, read_inventory, write_inventory, read_locations). */
const VERSION = "2025-01";
const SHOP = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;
const endpoint = (ctx: ChannelContext) => {
  const shop = String(ctx.config.shop ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase();
  if (!SHOP.test(shop)) throw new ChannelError("The shop address must look like your-store.myshopify.com.", 422);
  return `https://${shop}/admin/api/${VERSION}/graphql.json`;
};
async function gql(ctx: ChannelContext, query: string, variables: Record<string, unknown> = {}): Promise<unknown> {
  const r = await call(ctx.fetch, endpoint(ctx), { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": ctx.credentials.accessToken }, body: JSON.stringify({ query, variables }) });
  ensureOk(r, "talking to Shopify");
  const errors = arr(get(r.json, "errors"));
  if (errors.length) throw new ChannelError(`Shopify said: ${str(get(errors[0], "message")).slice(0, 200)}`);
  return get(r.json, "data");
}
const ORDERS = `query($q:String!,$after:String,$n:Int!){ orders(first:$n, after:$after, sortKey:UPDATED_AT, query:$q){ pageInfo{ hasNextPage endCursor }
  nodes{ id name createdAt updatedAt email shippingAddress{ name company address1 address2 city provinceCode zip countryCodeV2 phone } lineItems(first:100){ nodes{ sku currentQuantity title } } } } }`;

export const shopify: ChannelAdapter = {
  kind: "shopify", label: "Shopify",
  fields: [
    { key: "shop", label: "Shop address", required: true, placeholder: "your-store.myshopify.com" },
    { key: "accessToken", label: "Admin API access token", secret: true, required: true, help: "Shopify admin → Settings → Apps → Develop apps → your app → API credentials. Allow read_orders, read_inventory, write_inventory and read_locations." },
    { key: "locationId", label: "Stock location ID (optional)", help: "Which Shopify location receives the stock. Empty uses your first location." },
  ],
  validate(config, credentials) { needFields(config, credentials, ["shop"], ["accessToken"]); endpoint({ config, credentials, testMode: false, fetch: undefined as never }); },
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
          externalId: str(get(o, "id")), number: str(get(o, "name")).replace(/^#/, ""), updatedAt: str(get(o, "updatedAt")), placedAt: str(get(o, "createdAt")), buyer: str(get(a, "name")) || str(get(o, "email")),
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
    let location = String(ctx.config.locationId ?? "").trim();
    if (location && !location.startsWith("gid://")) location = `gid://shopify/Location/${location}`;
    if (!location) location = str(get(await gql(ctx, "{ locations(first:1){ nodes{ id } } }"), "locations", "nodes", 0, "id"));
    if (!location) throw new ChannelError("Shopify has no stock location to update.");
    for (const batch of chunk(items, 50)) {
      const q = batch.map((i) => `sku:'${i.sku.replace(/['\\]/g, "")}'`).join(" OR ");
      const found = new Map<string, string>();
      for (const n of arr(get(await gql(ctx, "query($q:String!){ inventoryItems(first:250, query:$q){ nodes{ id sku } } }", { q }), "inventoryItems", "nodes"))) found.set(str(get(n, "sku")).toLowerCase(), str(get(n, "id")));
      const known = batch.filter((i) => found.has(i.sku.toLowerCase()));
      for (const i of batch) if (!found.has(i.sku.toLowerCase())) results.push({ sku: i.sku, ok: false, message: "Not found in Shopify" });
      if (!known.length) continue;
      const d = await gql(ctx, "mutation($input:InventorySetQuantitiesInput!){ inventorySetQuantities(input:$input){ userErrors{ field message } } }",
        { input: { name: "available", reason: "correction", ignoreCompareQuantity: true, quantities: known.map((i) => ({ inventoryItemId: found.get(i.sku.toLowerCase()), locationId: location, quantity: i.quantity })) } });
      const errs = arr(get(d, "inventorySetQuantities", "userErrors"));
      for (const i of known) results.push({ sku: i.sku, ok: !errs.length, message: errs.length ? str(get(errs[0], "message")).slice(0, 160) : undefined });
    }
    return results;
  },
};
