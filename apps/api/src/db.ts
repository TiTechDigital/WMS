import pg from "pg";
import { config } from "./config.js";

// Return counts and numerics as JS numbers where safe: our quantities are integers well under 2^53.
pg.types.setTypeParser(20, (v) => Number(v)); // bigint (ledger ids, counts)
pg.types.setTypeParser(1700, (v) => Number(v)); // numeric (money, kg)

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export const createPool = (url = config.databaseUrl): Db => new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 20_000 });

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
