import type { Address, FieldDef, Fetch } from "../carriers/types.js";
export type { Address, FieldDef, Fetch };

/**
 * Sales channels. Every channel (Shopify, WooCommerce, Amazon, eBay) is one adapter with the same few operations. Adapters never touch the
 * database: they get the account's settings and secrets, make the channel's HTTP calls through the injected `fetch`, and return plain data.
 */
export interface ChannelOrder {
  externalId: string;
  number: string;
  /** When the channel last changed the order. The next sync asks for orders changed since the newest one seen. */
  updatedAt: string;
  placedAt: string;
  buyer: string;
  /** The shipping method the buyer chose, when the channel says (used to build waves per carrier). */
  carrier?: string;
  shipTo: Address | null;
  lines: { sku: string; quantity: number; title?: string }[];
}
export interface StockItem { sku: string; quantity: number }
export interface StockResult { sku: string; ok: boolean; message?: string }
export interface ChannelContext { config: Record<string, unknown>; credentials: Record<string, string>; testMode: boolean; fetch: Fetch; /** Resolves a host name to addresses; replaced in tests. */ lookup?: (host: string) => Promise<string[]> }

export interface ChannelAdapter {
  kind: string;
  label: string;
  /** Settings the user fills in. `secret` fields are encrypted and never sent back; the others live in config. */
  fields: FieldDef[];
  validate(config: Record<string, unknown>, credentials: Record<string, string>): void;
  /** Optional extra check before anything is sent (for example that a store address is not our own network). Returns a reason or null. */
  guard?(ctx: ChannelContext): Promise<string | null>;
  test(ctx: ChannelContext): Promise<{ ok: boolean; message: string }>;
  /** Orders that are paid and still to be shipped, changed since `since`. Returns at most `limit`, oldest first. */
  fetchOrders(ctx: ChannelContext, since: Date, limit: number): Promise<ChannelOrder[]>;
  pushStock(ctx: ChannelContext, items: StockItem[]): Promise<StockResult[]>;
}

export class ChannelError extends Error {
  constructor(message: string, readonly status = 502) { super(message); this.name = "ChannelError"; }
}
