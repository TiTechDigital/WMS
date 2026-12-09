import { amazon } from "./amazon.js";
import { ebay } from "./ebay.js";
import { shopify } from "./shopify.js";
import { woocommerce } from "./woocommerce.js";
import type { ChannelAdapter } from "./types.js";

export const CHANNELS: Record<string, ChannelAdapter> = { shopify, woocommerce, amazon, ebay };
export const channelFor = (kind: string): ChannelAdapter | undefined => CHANNELS[kind];
export * from "./types.js";
