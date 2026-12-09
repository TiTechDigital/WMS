import { checkEndpointUrl } from "../services/automation.js";
import { arr, basic, call, ensureOk, get, needFields, str } from "./http.js";
import { ChannelError, type ChannelAdapter, type ChannelContext, type ChannelOrder, type StockResult } from "./types.js";

/** WooCommerce REST API v3 with a consumer key and secret (Read/Write). Orders in "processing" status are the paid ones waiting to be shipped. */
const base = (ctx: ChannelContext) => {
  let u: URL;
  try { u = new URL(String(ctx.config.storeUrl ?? "").trim()); } catch { throw new ChannelError("The store address is not a web address.", 422); }
  if (u.protocol !== "https:") throw new ChannelError("The store address must start with https://.", 422);
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}/wp-json/wc/v3`;
};
const hdr = (ctx: ChannelContext) => ({ Authorization: basic(ctx.credentials.consumerKey, ctx.credentials.consumerSecret), Accept: "application/json", "Content-Type": "application/json" });

export const woocommerce: ChannelAdapter = {
  kind: "woocommerce", label: "WooCommerce",
  fields: [
    { key: "storeUrl", label: "Store address", required: true, placeholder: "https://shop.example.com" },
    { key: "consumerKey", label: "Consumer key", secret: true, required: true, help: "WooCommerce → Settings → Advanced → REST API → Add key, permission Read/Write." },
    { key: "consumerSecret", label: "Consumer secret", secret: true, required: true },
  ],
  validate(config, credentials) { needFields(config, credentials, ["storeUrl"], ["consumerKey", "consumerSecret"]); base({ config, credentials, testMode: false, fetch: undefined as never }); },
  /** The store is an address a customer typed in: refuse anything that points back at this server or a private network. */
  async guard(ctx) { return checkEndpointUrl(String(ctx.config.storeUrl ?? ""), ctx.lookup); },
  async test(ctx) {
    const r = await call(ctx.fetch, `${base(ctx)}/system_status`, { headers: hdr(ctx) });
    if (r.status === 404) { const o = await call(ctx.fetch, `${base(ctx)}/orders?per_page=1`, { headers: hdr(ctx) }); ensureOk(o, "reading orders"); return { ok: true, message: "Connected to your WooCommerce store." }; }
    ensureOk(r, "signing in to WooCommerce");
    return { ok: true, message: `Connected to ${str(get(r.json, "environment", "site_url")) || "your WooCommerce store"}.` };
  },
  async fetchOrders(ctx, since, limit) {
    const out: ChannelOrder[] = [];
    for (let page = 1; page <= 10 && out.length < limit; page++) {
      const r = await call(ctx.fetch, `${base(ctx)}/orders?status=processing&orderby=modified&order=asc&per_page=50&page=${page}&dates_are_gmt=true&modified_after=${encodeURIComponent(since.toISOString().replace("Z", ""))}`, { headers: hdr(ctx) });
      ensureOk(r, "reading WooCommerce orders");
      const rows = arr(r.json);
      for (const o of rows) {
        const s = get(o, "shipping"), b = get(o, "billing");
        const name = `${str(get(s, "first_name"))} ${str(get(s, "last_name"))}`.trim() || `${str(get(b, "first_name"))} ${str(get(b, "last_name"))}`.trim();
        const has = str(get(s, "address_1")) && str(get(s, "city"));
        out.push({
          externalId: str(get(o, "id")), number: str(get(o, "number")) || str(get(o, "id")), updatedAt: `${str(get(o, "date_modified_gmt"))}Z`, placedAt: `${str(get(o, "date_created_gmt"))}Z`, buyer: name, carrier: str(get(o, "shipping_lines", 0, "method_title")),
          shipTo: has ? { name: name || "Customer", company: str(get(s, "company")) || undefined, street1: str(get(s, "address_1")), street2: str(get(s, "address_2")) || undefined, city: str(get(s, "city")), postalCode: str(get(s, "postcode")), province: str(get(s, "state")) || undefined, country: str(get(s, "country")), phone: str(get(s, "phone")) || str(get(b, "phone")) || undefined, email: str(get(b, "email")) || undefined } : null,
          lines: arr(get(o, "line_items")).map((l) => ({ sku: str(get(l, "sku")), quantity: Number(get(l, "quantity")) || 0, title: str(get(l, "name")) })).filter((l) => l.quantity > 0),
        });
      }
      if (rows.length < 50) break;
    }
    return out.slice(0, limit);
  },
  async pushStock(ctx, items) {
    const results: StockResult[] = [];
    for (const i of items) {
      try {
        const f = await call(ctx.fetch, `${base(ctx)}/products?sku=${encodeURIComponent(i.sku)}`, { headers: hdr(ctx) });
        ensureOk(f, "looking up a product");
        const p = arr(f.json)[0];
        if (!p) { results.push({ sku: i.sku, ok: false, message: "Not found in WooCommerce" }); continue; }
        const id = str(get(p, "id")), parent = str(get(p, "parent_id"));
        const url = str(get(p, "type")) === "variation" && parent && parent !== "0" ? `${base(ctx)}/products/${parent}/variations/${id}` : `${base(ctx)}/products/${id}`;
        const u = await call(ctx.fetch, url, { method: "PUT", headers: hdr(ctx), body: JSON.stringify({ manage_stock: true, stock_quantity: i.quantity }) });
        ensureOk(u, "updating stock");
        results.push({ sku: i.sku, ok: true });
      } catch (e) { results.push({ sku: i.sku, ok: false, message: (e as Error).message.slice(0, 160) }); }
    }
    return results;
  },
};
