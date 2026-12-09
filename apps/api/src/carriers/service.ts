import type { Db } from "../db.js";
import { createSecretBox, type SecretBox } from "../auth/secret-box.js";
import { HttpError, notFound } from "../errors.js";
import { realFetch } from "./http.js";
import { adapterFor, CarrierError, type AdapterContext, type CarrierAdapter, type Fetch } from "./index.js";

export interface CarrierOptions { secretBox?: SecretBox | null; fetch?: Fetch }
type Q = Pick<Db, "query">;

/** Loads a connected carrier account and gives back its adapter plus a ready-to-use context (secrets decrypted, only here, never sent to the browser). */
export function createCarrierService(opts: CarrierOptions = {}) {
  const box = opts.secretBox === undefined ? createSecretBox(process.env.CARRIER_ENCRYPTION_KEY || process.env.MFA_ENCRYPTION_KEY, process.env.CARRIER_ENCRYPTION_KEY_PREVIOUS || process.env.MFA_ENCRYPTION_KEY_PREVIOUS) : opts.secretBox;
  const f = opts.fetch ?? realFetch;
  return {
    box,
    fetch: f,
    seal(credentials: Record<string, string>): string | null {
      if (!Object.keys(credentials).length) return null;
      if (!box) throw new HttpError(503, "encryption_key_missing", "Carrier passwords cannot be stored: no encryption key is set on the server (CARRIER_ENCRYPTION_KEY).");
      return box.encrypt(JSON.stringify(credentials));
    },
    open(boxed: string | null): Record<string, string> {
      if (!boxed) return {};
      if (!box) throw new HttpError(503, "encryption_key_missing", "No encryption key is set on the server, so carrier passwords cannot be read.");
      return JSON.parse(box.decrypt(boxed)) as Record<string, string>;
    },
    async account(db: Q, tenantId: string, id: string, anyStatus = false): Promise<{ adapter: CarrierAdapter; ctx: AdapterContext; row: { id: string; kind: string; name: string; active: boolean } }> {
      const row = (await db.query("SELECT id, kind, name, active, review_status AS \"reviewStatus\", test_mode AS \"testMode\", config, credentials FROM carrier_accounts WHERE id = $1 AND tenant_id = $2", [id, tenantId])).rows[0];
      if (!row) throw notFound("Carrier account");
      const adapter = adapterFor(row.kind);
      if (!adapter) throw new HttpError(422, "unknown_carrier", "This carrier type is not supported.");
      if (!anyStatus && row.reviewStatus !== "approved") throw new HttpError(409, "carrier_not_approved", "This carrier connection has not been approved yet.");
      return { adapter, row, ctx: { config: { ...row.config, name: row.name }, credentials: this.open(row.credentials), testMode: row.testMode, fetch: f } };
    },
  };
}
export type CarrierService = ReturnType<typeof createCarrierService>;
/** A carrier failure is the carrier's, not ours: show its message, not a crash. */
export const asHttp = (e: unknown): never => { if (e instanceof CarrierError) throw new HttpError(e.status === 422 ? 422 : 502, "carrier_error", e.message); throw e; };
