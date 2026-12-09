/**
 * Carrier layer. Every carrier (GLS, BRT, DHL, UPS or a customer's own "custom" carrier) is one adapter with the same few operations, so the
 * pack screen does not care which one it talks to. Adapters never touch the database: they get the account's settings and secrets, make
 * the carrier's HTTP calls through the injected `fetch`, and return plain data.
 */
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string>; arrayBuffer?(): Promise<ArrayBuffer> }>;

export interface Address {
  name: string; company?: string; street1: string; street2?: string;
  city: string; postalCode: string; province?: string; country: string; phone?: string; email?: string;
}
export interface Parcel { code: string; weightKg: number; lengthCm?: number; widthCm?: number; heightCm?: number }
export interface ShipmentRequest {
  reference: string; from: Address; to: Address; parcels: Parcel[]; service?: string;
  codAmount?: number; currency?: string; contents?: string;
  /** Pickup point (carrier's own id) when the chosen service delivers to a point instead of the door. */
  servicePoint?: string;
}
export interface Rate { service: string; serviceName: string; cost: number; currency: string; transitDays: number | null; estimated: boolean; /** Delivery goes to a pickup point the sender must choose. */ needsServicePoint?: boolean; /** Carrier code to search pickup points for. */ pointCarrier?: string }
export interface ServicePoint { id: string; name: string; street: string; postalCode: string; city: string; distanceM: number | null; openNow?: boolean }
export interface ServicePointQuery { country: string; postalCode: string; carrier: string }
export type LabelFormat = "pdf" | "zpl" | "png" | "gif" | "svg";
export interface CreatedParcel { code: string; tracking: string; carrierParcelId?: string; label: { format: LabelFormat; data: string } | null }
export interface CreatedShipment { carrierShipmentId: string; parcels: CreatedParcel[]; cost: number | null; currency: string; /** Stokka Shipping only: what Stokka paid the aggregator (in the same currency), for the usage ledger. */ providerCost?: number; provider?: string }
export type TrackStatus = "created" | "in_transit" | "out_for_delivery" | "delivered" | "exception" | "returned";
export interface TrackEvent { status: TrackStatus; description: string; location?: string; occurredAt: string }

export interface FieldDef { key: string; label: string; secret?: boolean; required?: boolean; placeholder?: string; help?: string }
export interface AdapterContext { config: Record<string, unknown>; credentials: Record<string, string>; testMode: boolean; fetch: Fetch }

export interface CarrierAdapter {
  kind: string;
  label: string;
  /** Settings the user fills in when connecting this carrier. `secret` fields are encrypted and never sent back. */
  fields: FieldDef[];
  /** Whether the carrier's own API can cancel a label. When it cannot, voiding only voids it here and the user is told. */
  canVoid: boolean;
  /** Throws a CarrierError with a plain message when settings are missing or wrong. */
  validate(config: Record<string, unknown>, credentials: Record<string, string>): void;
  test(ctx: AdapterContext): Promise<{ ok: boolean; message: string }>;
  rates(ctx: AdapterContext, req: ShipmentRequest): Promise<Rate[]>;
  create(ctx: AdapterContext, req: ShipmentRequest): Promise<CreatedShipment>;
  /** Optional: pickup points near a postcode, for services that deliver to a point. */
  servicePoints?(ctx: AdapterContext, q: ServicePointQuery): Promise<ServicePoint[]>;
  void(ctx: AdapterContext, shipment: { carrierShipmentId: string; trackings: string[]; reference: string }): Promise<void>;
  track(ctx: AdapterContext, tracking: string): Promise<TrackEvent[]>;
  trackingUrl(config: Record<string, unknown>, tracking: string): string | null;
}

export class CarrierError extends Error {
  constructor(message: string, readonly status = 502) { super(message); this.name = "CarrierError"; }
}
