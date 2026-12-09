import { brt } from "./brt.js";
import { custom } from "./custom.js";
import { dhl } from "./dhl.js";
import { easypost } from "./easypost.js";
import { sendcloud } from "./sendcloud.js";
import { fedex } from "./fedex.js";
import { gls } from "./gls.js";
import { stokka } from "./stokka.js";
import { ups } from "./ups.js";
import type { CarrierAdapter } from "./types.js";

export const ADAPTERS: Record<string, CarrierAdapter> = { gls, brt, dhl, ups, fedex, easypost, sendcloud, stokka, custom };
export const KINDS = Object.keys(ADAPTERS);
export const adapterFor = (kind: string): CarrierAdapter | undefined => ADAPTERS[kind];
export * from "./types.js";
