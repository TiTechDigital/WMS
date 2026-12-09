import { arr, call, ensureOk, form, get, needFields, str } from "./http.js";
import { ChannelError, type ChannelAdapter, type ChannelContext, type ChannelOrder, type StockResult } from "./types.js";

/** Amazon Selling Partner API (self-authorised app with a refresh token). Orders API for orders, Listings Items API for stock. */
const HOSTS: Record<string, string> = { eu: "sellingpartnerapi-eu.amazon.com", na: "sellingpartnerapi-na.amazon.com", fe: "sellingpartnerapi-fe.amazon.com" };
const host = (ctx: ChannelContext) => {
  const h = HOSTS[String(ctx.config.region ?? "eu").trim().toLowerCase()];
  if (!h) throw new ChannelError("Region must be eu, na or fe.", 422);
  return `https://${ctx.testMode ? "sandbox." : ""}${h}`;
};
async function token(ctx: ChannelContext): Promise<string> {
  const r = await call(ctx.fetch, "https://api.amazon.com/auth/o2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form({ grant_type: "refresh_token", refresh_token: ctx.credentials.refreshToken, client_id: ctx.credentials.clientId, client_secret: ctx.credentials.clientSecret }) });
  ensureOk(r, "signing in to Amazon");
  const t = str(get(r.json, "access_token"));
  if (!t) throw new ChannelError("Amazon did not give an access token.");
  return t;
}
const api = (ctx: ChannelContext, t: string, path: string, init: { method?: string; body?: unknown; token?: string } = {}) =>
  call(ctx.fetch, `${host(ctx)}${path}`, { method: init.method, headers: { "x-amz-access-token": init.token ?? t, "Content-Type": "application/json", Accept: "application/json" }, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

export const amazon: ChannelAdapter = {
  kind: "amazon", label: "Amazon",
  fields: [
    { key: "region", label: "Region", required: true, placeholder: "eu", help: "eu (Europe, Italy), na (North America) or fe (Far East)." },
    { key: "marketplaceId", label: "Marketplace ID", required: true, placeholder: "A11IL2PNWYXI5", help: "Italy A11IL2PNWYXI5, Germany A1PA6795UKMFR9, France A13V1IB3VIYZZH, Spain A1RKKUPIHCS9HS, UK A1F83G8C2ARO7P." },
    { key: "sellerId", label: "Seller ID", required: true },
    { key: "clientId", label: "LWA client ID", secret: true, required: true },
    { key: "clientSecret", label: "LWA client secret", secret: true, required: true },
    { key: "refreshToken", label: "Refresh token", secret: true, required: true, help: "From Seller Central → Apps and services → Develop apps → authorise your own app." },
  ],
  validate(config, credentials) { needFields(config, credentials, ["region", "marketplaceId", "sellerId"], ["clientId", "clientSecret", "refreshToken"]); },
  async test(ctx) {
    const t = await token(ctx);
    const r = await api(ctx, t, `/sellers/v1/marketplaceParticipations`);
    ensureOk(r, "reading your seller account");
    return { ok: true, message: "Connected to Amazon Seller Central." };
  },
  async fetchOrders(ctx, since, limit) {
    const t = await token(ctx);
    const mp = encodeURIComponent(String(ctx.config.marketplaceId));
    const out: ChannelOrder[] = [];
    let next = "";
    for (let page = 0; page < 5 && out.length < limit; page++) {
      const path = next ? `/orders/v0/orders?NextToken=${encodeURIComponent(next)}` : `/orders/v0/orders?MarketplaceIds=${mp}&LastUpdatedAfter=${encodeURIComponent(since.toISOString())}&OrderStatuses=Unshipped,PartiallyShipped&MaxResultsPerPage=50`;
      const r = await api(ctx, t, path);
      ensureOk(r, "reading Amazon orders");
      for (const o of arr(get(r.json, "payload", "Orders"))) {
        if (out.length >= limit) break;
        const id = str(get(o, "AmazonOrderId"));
        const items = await api(ctx, t, `/orders/v0/orders/${encodeURIComponent(id)}/orderItems`);
        ensureOk(items, "reading Amazon order lines");
        // The delivery address is personal data: Amazon only gives it with a short-lived "restricted data token". Without one the order still comes in, without its address.
        let shipTo: ChannelOrder["shipTo"] = null;
        let buyer = "";
        try {
          const path = `/orders/v0/orders/${encodeURIComponent(id)}/address`;
          const rdt = await api(ctx, t, "/tokens/2021-03-01/restrictedDataToken", { method: "POST", body: { restrictedResources: [{ method: "GET", path, dataElements: ["shippingAddress"] }] } });
          const rt = str(get(rdt.json, "restrictedDataToken"));
          if (rt) {
            const a = get((await api(ctx, t, path, { token: rt })).json, "payload", "ShippingAddress");
            if (a) { buyer = str(get(a, "Name")); shipTo = { name: buyer || "Customer", street1: str(get(a, "AddressLine1")), street2: str(get(a, "AddressLine2")) || undefined, city: str(get(a, "City")), postalCode: str(get(a, "PostalCode")), province: str(get(a, "StateOrRegion")) || undefined, country: str(get(a, "CountryCode")), phone: str(get(a, "Phone")) || undefined }; }
          }
        } catch { /* keep going without the address */ }
        out.push({ externalId: id, number: id, updatedAt: str(get(o, "LastUpdateDate")), placedAt: str(get(o, "PurchaseDate")), buyer, shipTo, carrier: str(get(o, "ShipServiceLevel")),
          lines: arr(get(items.json, "payload", "OrderItems")).map((l) => ({ sku: str(get(l, "SellerSKU")), quantity: Number(get(l, "QuantityOrdered")) || 0, title: str(get(l, "Title")) })).filter((l) => l.quantity > 0) });
      }
      next = str(get(r.json, "payload", "NextToken"));
      if (!next) break;
    }
    return out.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  },
  async pushStock(ctx, items) {
    const t = await token(ctx);
    const results: StockResult[] = [];
    for (const i of items) {
      try {
        const r = await api(ctx, t, `/listings/2021-08-01/items/${encodeURIComponent(String(ctx.config.sellerId))}/${encodeURIComponent(i.sku)}?marketplaceIds=${encodeURIComponent(String(ctx.config.marketplaceId))}`,
          { method: "PATCH", body: { productType: "PRODUCT", patches: [{ op: "replace", path: "/attributes/fulfillment_availability", value: [{ fulfillment_channel_code: "DEFAULT", quantity: i.quantity }] }] } });
        if (r.status === 404) { results.push({ sku: i.sku, ok: false, message: "Not found on Amazon" }); continue; }
        ensureOk(r, "updating Amazon stock");
        const status = str(get(r.json, "status"));
        results.push({ sku: i.sku, ok: status !== "INVALID", message: status === "INVALID" ? str(get(r.json, "issues", 0, "message")).slice(0, 160) : undefined });
      } catch (e) { results.push({ sku: i.sku, ok: false, message: (e as Error).message.slice(0, 160) }); }
    }
    return results;
  },
};
