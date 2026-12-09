import { arr, basic, call, chunk, ensureOk, form, get, needFields, str } from "./http.js";
import { ChannelError, type ChannelAdapter, type ChannelContext, type ChannelOrder, type StockResult } from "./types.js";

/** eBay Sell APIs: Fulfillment API for orders, Inventory API for quantities. Uses the seller's OAuth refresh token (user token). */
const host = (ctx: ChannelContext) => (ctx.testMode ? "https://api.sandbox.ebay.com" : "https://api.ebay.com");
const SCOPES = "https://api.ebay.com/oauth/api_scope/sell.fulfillment https://api.ebay.com/oauth/api_scope/sell.inventory";
async function token(ctx: ChannelContext): Promise<string> {
  const r = await call(ctx.fetch, `${host(ctx)}/identity/v1/oauth2/token`, { method: "POST", headers: { Authorization: basic(ctx.credentials.clientId, ctx.credentials.clientSecret), "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ grant_type: "refresh_token", refresh_token: ctx.credentials.refreshToken, scope: SCOPES }) });
  ensureOk(r, "signing in to eBay");
  const t = str(get(r.json, "access_token"));
  if (!t) throw new ChannelError("eBay did not give an access token.");
  return t;
}
const api = (ctx: ChannelContext, t: string, path: string, init: { method?: string; body?: unknown } = {}) =>
  call(ctx.fetch, `${host(ctx)}${path}`, { method: init.method, headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json", Accept: "application/json", "Content-Language": "en-US" }, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

export const ebay: ChannelAdapter = {
  kind: "ebay", label: "eBay",
  fields: [
    { key: "clientId", label: "App ID (client ID)", secret: true, required: true },
    { key: "clientSecret", label: "Cert ID (client secret)", secret: true, required: true },
    { key: "refreshToken", label: "Refresh token", secret: true, required: true, help: "From the eBay developer portal: sign in as the seller to your app and copy the refresh token." },
  ],
  validate(config, credentials) { needFields(config, credentials, [], ["clientId", "clientSecret", "refreshToken"]); },
  async test(ctx) {
    const t = await token(ctx);
    const r = await api(ctx, t, "/sell/fulfillment/v1/order?limit=1");
    ensureOk(r, "reading eBay orders");
    return { ok: true, message: `Connected to eBay${ctx.testMode ? " (sandbox)" : ""}.` };
  },
  async fetchOrders(ctx, since, limit) {
    const t = await token(ctx);
    const out: ChannelOrder[] = [];
    for (let offset = 0; offset < 500 && out.length < limit; offset += 50) {
      const filter = `orderfulfillmentstatus:{NOT_STARTED|IN_PROGRESS},lastmodifieddate:[${since.toISOString()}..]`;
      const r = await api(ctx, t, `/sell/fulfillment/v1/order?filter=${encodeURIComponent(filter)}&limit=50&offset=${offset}`);
      ensureOk(r, "reading eBay orders");
      const rows = arr(get(r.json, "orders"));
      for (const o of rows) {
        if (str(get(o, "cancelStatus", "cancelState")) === "CANCELED") continue;
        const to = get(o, "fulfillmentStartInstructions", 0, "shippingStep", "shipTo"), a = get(to, "contactAddress");
        out.push({
          externalId: str(get(o, "orderId")), number: str(get(o, "orderId")), updatedAt: str(get(o, "lastModifiedDate")) || str(get(o, "creationDate")), placedAt: str(get(o, "creationDate")), carrier: str(get(o, "fulfillmentStartInstructions", 0, "shippingStep", "shippingServiceCode")), buyer: str(get(to, "fullName")),
          shipTo: a ? { name: str(get(to, "fullName")) || "Customer", street1: str(get(a, "addressLine1")), street2: str(get(a, "addressLine2")) || undefined, city: str(get(a, "city")), postalCode: str(get(a, "postalCode")), province: str(get(a, "stateOrProvince")) || undefined, country: str(get(a, "countryCode")), phone: str(get(to, "primaryPhone", "phoneNumber")) || undefined, email: str(get(to, "email")) || undefined } : null,
          lines: arr(get(o, "lineItems")).map((l) => ({ sku: str(get(l, "sku")), quantity: Number(get(l, "quantity")) || 0, title: str(get(l, "title")) })).filter((l) => l.quantity > 0),
        });
      }
      if (rows.length < 50) break;
    }
    return out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, limit);
  },
  async pushStock(ctx, items) {
    const t = await token(ctx);
    const results: StockResult[] = [];
    for (const batch of chunk(items, 25)) {
      try {
        const r = await api(ctx, t, "/sell/inventory/v1/bulk_update_price_quantity", { method: "POST", body: { requests: batch.map((i) => ({ sku: i.sku, shipToLocationAvailability: { quantity: i.quantity } })) } });
        ensureOk(r, "updating eBay stock");
        const by = new Map(arr(get(r.json, "responses")).map((x) => [str(get(x, "sku")), x]));
        for (const i of batch) {
          const x = by.get(i.sku);
          const code = Number(get(x, "statusCode"));
          results.push({ sku: i.sku, ok: code >= 200 && code < 300, message: code >= 200 && code < 300 ? undefined : str(get(x, "errors", 0, "message")).slice(0, 160) || "eBay did not update it" });
        }
      } catch (e) { for (const i of batch) results.push({ sku: i.sku, ok: false, message: (e as Error).message.slice(0, 160) }); }
    }
    return results;
  },
};
