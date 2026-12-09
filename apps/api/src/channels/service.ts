import { audit } from "../audit.js";
import { listTenantIds, runAsTenant, withTx, type Db } from "../db.js";
import { HttpError, notFound } from "../errors.js";
import type { CarrierService } from "../carriers/service.js";
import { channelFor, ChannelError, type ChannelAdapter, type ChannelContext, type ChannelOrder } from "./index.js";

type Q = Pick<Db, "query">;
const PREFIX: Record<string, string> = { shopify: "SHOP", woocommerce: "WOO", amazon: "AMZ", ebay: "EBAY" };
const ORDERS_PER_SYNC = 100;
const STOCK_PER_SYNC = 500;
/** An account is looked at again this often by the background worker. */
export const SYNC_EVERY_MINUTES = 5;

interface AccountRow { id: string; tenantId: string; siteId: string; kind: string; name: string; customer: string; active: boolean; syncOrders: boolean; syncStock: boolean; cursor: Date | null; testMode: boolean }
export interface SyncReport { imported: number; waiting: number; stockSent: number; stockFailed: number; error: string | null }

export function createChannelService(carriers: CarrierService, opts: { lookup?: (host: string) => Promise<string[]> } = {}) {
  async function load(db: Q, tenantId: string, id: string): Promise<{ row: AccountRow; adapter: ChannelAdapter; ctx: ChannelContext }> {
    const r = (await db.query(`SELECT id, tenant_id AS "tenantId", site_id AS "siteId", kind, name, customer, active, sync_orders AS "syncOrders", sync_stock AS "syncStock", orders_cursor AS cursor,
        config, credentials FROM channel_accounts WHERE id = $1 AND tenant_id = $2`, [id, tenantId])).rows[0];
    if (!r) throw notFound("Sales channel");
    const adapter = channelFor(r.kind);
    if (!adapter) throw new HttpError(422, "unknown_channel", "This sales channel is not supported.");
    const test = Boolean((r.config as Record<string, unknown>).sandbox);
    return { row: { ...r, testMode: test }, adapter, ctx: { config: r.config, credentials: carriers.open(r.credentials), testMode: test, fetch: carriers.fetch, lookup: opts.lookup } };
  }

  /** Brings one channel order in. Never throws for a problem with the order itself: it is saved as an "issue" and tried again at the next sync. */
  async function importOne(db: Db, a: AccountRow, o: ChannelOrder): Promise<"imported" | "skipped" | "waiting"> {
    return withTx(db, async (tx) => {
      if ((await tx.query("SELECT 1 FROM channel_orders WHERE account_id = $1 AND external_id = $2", [a.id, o.externalId])).rowCount) {
        await tx.query("DELETE FROM channel_issues WHERE account_id = $1 AND external_id = $2", [a.id, o.externalId]);
        return "skipped";
      }
      const park = async (message: string) => {
        await tx.query(`INSERT INTO channel_issues(tenant_id, account_id, external_id, external_number, message, payload) VALUES ($1,$2,$3,$4,$5,$6)
          ON CONFLICT (account_id, external_id) DO UPDATE SET message = EXCLUDED.message, payload = EXCLUDED.payload, updated_at = now()`, [a.tenantId, a.id, o.externalId, o.number, message.slice(0, 300), JSON.stringify(o)]);
        return "waiting" as const;
      };
      if (!o.lines.length) return park("The order has no items to ship.");
      if (o.lines.some((l) => !l.sku.trim())) return park("A line has no SKU, so it cannot be matched to a product.");
      const skus = [...new Set(o.lines.map((l) => l.sku.trim().toLowerCase()))];
      const prods = (await tx.query("SELECT id, sku, owner FROM products WHERE tenant_id = $1 AND lower(sku) = ANY($2)", [a.tenantId, skus])).rows as { id: string; sku: string; owner: string }[];
      const bySku = new Map(prods.map((p) => [p.sku.toLowerCase(), p]));
      const missing = [...new Set(o.lines.filter((l) => !bySku.has(l.sku.trim().toLowerCase())).map((l) => l.sku.trim()))];
      if (missing.length) return park(`No product with SKU ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? "…" : ""}. Add it to Products with the same SKU, and the order comes in at the next sync.`);
      const foreign = prods.find((p) => p.owner !== "" && p.owner !== a.customer);
      if (foreign) return park(`${foreign.sku} belongs to ${foreign.owner}, so it cannot go on an order for ${a.customer || "no client"}. Set the client name on this channel.`);
      let number = `${PREFIX[a.kind] ?? "CH"}-${o.number}`.slice(0, 40);
      if ((await tx.query("SELECT 1 FROM orders WHERE tenant_id = $1 AND number = $2", [a.tenantId, number])).rowCount) number = `${number.slice(0, 34)}-${a.id.slice(0, 5)}`;
      const ins = await tx.query("INSERT INTO orders(tenant_id, site_id, number, customer, ship_to, carrier) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [a.tenantId, a.siteId, number, a.customer, o.shipTo && o.shipTo.street1 && o.shipTo.country.length === 2 ? JSON.stringify(o.shipTo) : null, (o.carrier ?? "").slice(0, 60)]);
      const qty = new Map<string, number>();
      for (const l of o.lines) { const p = bySku.get(l.sku.trim().toLowerCase())!; qty.set(p.id, (qty.get(p.id) ?? 0) + Math.min(l.quantity, 1_000_000)); }
      for (const [pid, q] of qty) await tx.query("INSERT INTO order_lines(tenant_id, order_id, product_id, quantity) VALUES ($1,$2,$3,$4)", [a.tenantId, ins.rows[0].id, pid, q]);
      await tx.query("INSERT INTO channel_orders(tenant_id, account_id, external_id, external_number, order_id) VALUES ($1,$2,$3,$4,$5)", [a.tenantId, a.id, o.externalId, o.number, ins.rows[0].id]);
      await tx.query("DELETE FROM channel_issues WHERE account_id = $1 AND external_id = $2", [a.id, o.externalId]);
      await audit(tx, { tenantId: a.tenantId, action: "order.imported", entity: number, details: { channel: a.name, kind: a.kind, externalNumber: o.number } });
      return "imported";
    });
  }

  async function syncOrders(db: Db, a: AccountRow, adapter: ChannelAdapter, ctx: ChannelContext): Promise<{ imported: number; waiting: number }> {
    let imported = 0, waiting = 0;
    const seen = new Set<string>();
    // Orders that were waiting for a product are tried first.
    for (const i of (await db.query("SELECT payload FROM channel_issues WHERE account_id = $1 AND tenant_id = $2 ORDER BY created_at LIMIT 100", [a.id, a.tenantId])).rows) {
      const r = await importOne(db, a, i.payload as ChannelOrder);
      seen.add((i.payload as ChannelOrder).externalId);
      if (r === "imported") imported++; else if (r === "waiting") waiting++;
    }
    const since = new Date((a.cursor?.getTime() ?? Date.now()) - 1000);
    const orders = await adapter.fetchOrders(ctx, since, ORDERS_PER_SYNC);
    let newest = a.cursor;
    for (const o of orders) {
      if (!seen.has(o.externalId)) {
        const r = await importOne(db, a, o);
        if (r === "imported") imported++; else if (r === "waiting") waiting++;
      }
      const at = new Date(o.updatedAt);
      if (!Number.isNaN(at.getTime()) && (!newest || at > newest)) newest = at;
    }
    if (newest && newest !== a.cursor) await db.query("UPDATE channel_accounts SET orders_cursor = $1 WHERE id = $2 AND tenant_id = $3", [newest, a.id, a.tenantId]);
    return { imported, waiting };
  }

  /** Sends the available quantity (on hand minus reserved, not on hold) of every product whose number changed since the last time. */
  async function syncStock(db: Db, a: AccountRow, adapter: ChannelAdapter, ctx: ChannelContext): Promise<{ sent: number; failed: number; firstError: string | null }> {
    const rows = (await db.query(`SELECT p.id, p.sku, GREATEST(COALESCE(sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL), 0), 0)::int AS qty, cs.last_quantity AS last
        FROM products p LEFT JOIN inventory i ON i.product_id = p.id AND i.tenant_id = p.tenant_id AND i.site_id = $2
        LEFT JOIN channel_stock cs ON cs.account_id = $3 AND cs.product_id = p.id
       WHERE p.tenant_id = $1 AND p.status = 'active' AND p.owner = $4
       GROUP BY p.id, p.sku, cs.last_quantity HAVING cs.last_quantity IS NULL OR cs.last_quantity <> GREATEST(COALESCE(sum(i.total - i.reserved) FILTER (WHERE i.hold IS NULL), 0), 0)
       ORDER BY p.sku LIMIT ${STOCK_PER_SYNC}`, [a.tenantId, a.siteId, a.id, a.customer])).rows as { id: string; sku: string; qty: number }[];
    if (!rows.length) return { sent: 0, failed: 0, firstError: null };
    const results = await adapter.pushStock(ctx, rows.map((r) => ({ sku: r.sku, quantity: r.qty })));
    const by = new Map(results.map((r) => [r.sku, r]));
    let sent = 0, failed = 0, firstError: string | null = null;
    for (const r of rows) {
      const x = by.get(r.sku);
      const notFound = !x?.ok && /^Not found/i.test(x?.message ?? "");
      if (x?.ok) sent++; else if (!notFound) { failed++; firstError ??= `${r.sku}: ${x?.message ?? "no answer"}`; }
      // A product the shop does not have is remembered too, so it is not asked about again until its number changes.
      if (x?.ok || notFound) await db.query(`INSERT INTO channel_stock(tenant_id, account_id, product_id, last_quantity) VALUES ($1,$2,$3,$4)
        ON CONFLICT (account_id, product_id) DO UPDATE SET last_quantity = EXCLUDED.last_quantity, pushed_at = now()`, [a.tenantId, a.id, r.id, r.qty]);
    }
    return { sent, failed, firstError };
  }

  /** One full pass for one channel: orders in, then stock out. A failing channel records the reason and does not stop the others. */
  async function syncAccount(db: Db, tenantId: string, id: string): Promise<SyncReport> {
    const { row, adapter, ctx } = await load(db, tenantId, id);
    const rep: SyncReport = { imported: 0, waiting: 0, stockSent: 0, stockFailed: 0, error: null };
    try {
      const why = adapter.guard ? await adapter.guard(ctx) : null;
      if (why) throw new ChannelError(why, 422);
      if (row.syncOrders) {
        const o = await syncOrders(db, row, adapter, ctx);
        rep.imported = o.imported; rep.waiting = o.waiting;
        await db.query("UPDATE channel_accounts SET last_order_sync_at = now() WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
      }
      if (row.syncStock) {
        const s = await syncStock(db, row, adapter, ctx);
        rep.stockSent = s.sent; rep.stockFailed = s.failed;
        if (s.firstError) rep.error = `Stock: ${s.failed} not updated, first: ${s.firstError}`;
        await db.query("UPDATE channel_accounts SET last_stock_sync_at = now() WHERE id = $1 AND tenant_id = $2", [id, tenantId]);
      }
    } catch (e) { rep.error = e instanceof ChannelError || e instanceof HttpError ? e.message : "The sync failed. It will be tried again."; if (!(e instanceof ChannelError || e instanceof HttpError)) console.error("channel sync", e); }
    await db.query("UPDATE channel_accounts SET last_error = $1 WHERE id = $2 AND tenant_id = $3", [rep.error, id, tenantId]);
    return rep;
  }

  /** The background pass over every company's switched-on channels. Several API instances may run it: a channel is claimed before it is synced. */
  async function syncDue(db: Db): Promise<number> {
    let n = 0;
    for (const t of await listTenantIds(db)) n += await runAsTenant(t, async () => {
      const due = (await db.query(`UPDATE channel_accounts SET last_order_sync_at = now() WHERE tenant_id = $1 AND active AND (sync_orders OR sync_stock)
          AND (last_order_sync_at IS NULL OR last_order_sync_at < now() - make_interval(mins => $2)) RETURNING id`, [t, SYNC_EVERY_MINUTES])).rows as { id: string }[];
      for (const d of due) await syncAccount(db, t, d.id).catch(() => undefined);
      return due.length;
    });
    return n;
  }
  return { load, syncAccount, syncDue, seal: carriers.seal.bind(carriers), open: carriers.open.bind(carriers) };
}
export type ChannelService = ReturnType<typeof createChannelService>;
