import { AsyncLocalStorage } from "node:async_hooks";
import pg from "pg";
import { config } from "./config.js";

// Return counts and numerics as JS numbers where safe: our quantities are integers well under 2^53.
pg.types.setTypeParser(20, (v) => Number(v)); // bigint (ledger ids, counts)
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric (money, kg)

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scope = new AsyncLocalStorage<{ tenantId: string }>();

/** The company the running code is working for, if any. */
export const currentTenant = (): string | null => scope.getStore()?.tenantId ?? null;

/**
 * Runs `fn` as one company. Every database statement made inside it (directly or in anything it awaits) carries that company in a
 * transaction-local setting, which the row-level-security policies read. Outside any scope a restricted role sees no rows at all.
 */
export function runAsTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
  if (!UUID.test(tenantId)) throw new Error("runAsTenant needs a tenant id");
  return scope.run({ tenantId }, fn);
}

/** Callback form of runAsTenant, for Fastify hooks: everything the request does after `next()` runs as that company. */
export function enterTenantScope(tenantId: string, next: () => void): void {
  if (!UUID.test(tenantId)) throw new Error("enterTenantScope needs a tenant id");
  scope.run({ tenantId }, next);
}

/** The statement that starts a transaction for a company. The id is validated as a UUID, so it can sit in the text safely (simple protocol, one round trip). */
const begin = (tenantId: string) => `BEGIN; SELECT set_config('app.tenant_id', '${tenantId}', true)`;

type Client = pg.PoolClient & { __tenantAware?: boolean };

/**
 * A pool that knows which company each statement is for. A statement made inside runAsTenant runs in its own transaction with the
 * company set *locally to that transaction*: it ends with it, so the setting can never leak to the next user of a pooled connection.
 * A transaction opened by withTx gets the same setting at BEGIN.
 */
export class TenantPool extends pg.Pool {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  query(...args: any[]): any {
    const tenantId = currentTenant();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plain = (super.query as any).bind(this);
    if (!tenantId || typeof args[args.length - 1] === "function") return plain(...args);
    return (async () => {
      const client = await super.connect();
      try {
        await client.query(begin(tenantId));
        const out = await client.query(args[0], args[1]);
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    })();
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  connect(...args: any[]): any {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const got = (super.connect as any).apply(this, args);
    if (typeof args[0] === "function") return got;
    return (got as Promise<Client>).then((c) => {
      if (!c.__tenantAware) {
        c.__tenantAware = true;
        const q = c.query.bind(c) as (...a: unknown[]) => unknown;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (c as any).query = (...a: any[]) => {
          const t = currentTenant();
          if (t && typeof a[0] === "string" && a[0] === "BEGIN") return q(begin(t));
          return q(...a);
        };
      }
      return c;
    });
  }
}

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export interface PoolOptions { role?: string }

/** `role` makes every connection act as that database role (used by the tests to exercise the restricted runtime role). */
export const createPool = (url = config.databaseUrl, opts: PoolOptions = {}): Db =>
  new TenantPool({ connectionString: url, max: 10, connectionTimeoutMillis: 20_000, ...(opts.role ? { options: `-c role=${opts.role}` } : {}) });

/** Run `fn` in one transaction; roll back if it throws. */
export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query("BEGIN");
    const out = await fn(tx);
    await tx.query("COMMIT");
    return out;
  } catch (e) {
    await tx.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    tx.release();
  }
}

/** Every company id, for background jobs that serve all of them (the runtime role may not read the tenants table whole). */
export async function listTenantIds(db: Db): Promise<string[]> {
  return (await db.query<{ id: string }>("SELECT list_tenant_ids() AS id")).rows.map((r) => r.id);
}
