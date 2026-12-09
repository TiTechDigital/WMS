import type { Db } from "../db.js";
import { createSecretBox, type SecretBox } from "../auth/secret-box.js";
import { HttpError, notFound } from "../errors.js";
import { realFetch } from "./http.js";
import type { PlatformKeys } from "./stokka.js";
import { adapterFor, CarrierError, type AdapterContext, type CarrierAdapter, type Fetch } from "./index.js";

export interface CarrierOptions { secretBox?: SecretBox | null; fetch?: Fetch; platform?: PlatformKeys }
type Q = Pick<Db, "query">;

/** Loads a connected carrier account and gives back its adapter plus a ready-to-use context (secrets decrypted, only here, never sent to the browser). */
export function createCarrierService(opts: CarrierOptions = {}) {
  const box = opts.secretBox === undefined ? createSecretBox(process.env.CARRIER_ENCRYPTION_KEY || process.env.MFA_ENCRYPTION_KEY, process.env.CARRIER_ENCRYPTION_KEY_PREVIOUS || process.env.MFA_ENCRYPTION_KEY_PREVIOUS) : opts.secretBox;
  const f = opts.fetch ?? realFetch;
  /** Stokka's own aggregator accounts, from the server's environment. Never stored per company and never sent to a browser. */
  const platform: PlatformKeys = opts.platform ?? { easypostKey: process.env.STOKKA_EASYPOST_KEY, sendcloudPublic: process.env.STOKKA_SENDCLOUD_PUBLIC, sendcloudSecret: process.env.STOKKA_SENDCLOUD_SECRET, usdToEur: Number(process.env.STOKKA_USD_TO_EUR) || 0.92 };
  return {
    box,
    fetch: f,
    platform,
    platformReady: () => Boolean(platform.easypostKey || (platform.sendcloudPublic && platform.sendcloudSecret)),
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
      const config: Record<string, unknown> = { ...row.config, name: row.name };
      if (row.kind === "stokka") {
        const t = (await db.query("SELECT markup_pct::float8 AS \"markupPct\", label_fee::float8 AS \"labelFee\" FROM shipping_terms WHERE tenant_id = $1", [tenantId])).rows[0];
        config.terms = t ?? { markupPct: 15, labelFee: 0.25 };
        config.platform = platform;
      }
      return { adapter, row, ctx: { config, credentials: this.open(row.credentials), testMode: row.testMode, fetch: f } };
    },
  };
}
export type CarrierService = ReturnType<typeof createCarrierService>;
/** A carrier failure is the carrier's, not ours: show its message, not a crash. */
export const asHttp = (e: unknown): never => { if (e instanceof CarrierError) throw new HttpError(e.status === 422 ? 422 : 502, "carrier_error", e.message); throw e; };
