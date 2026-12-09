import { brt } from "./brt.js";
import { custom } from "./custom.js";
import { dhl } from "./dhl.js";
import { gls } from "./gls.js";
import { ups } from "./ups.js";
import type { CarrierAdapter } from "./types.js";

export const ADAPTERS: Record<string, CarrierAdapter> = { gls, brt, dhl, ups, custom };
export const KINDS = Object.keys(ADAPTERS);
export const adapterFor = (kind: string): CarrierAdapter | undefined => ADAPTERS[kind];
export * from "./types.js";
