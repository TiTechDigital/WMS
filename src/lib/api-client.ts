/**
 * Typed client for the Stokka API (apps/api). Requests go to the same origin under /api (Next.js proxies them),
 * so the session cookie is first-party and never readable by scripts.
 */
import { getLocale } from "@/lib/i18n";
import { deviceIdentity } from "@/lib/device";
import { enqueue, isQueueable, looksOffline, type QueuedCall } from "@/lib/offline-queue";
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export type Fetch = typeof fetch;
export interface ApiOptions { baseUrl?: string; fetch?: Fetch }

export interface ApiUser { id: string; tenantId: string; email: string; name: string; role: string; siteIds: string[]; extraModules?: string[]; hiddenModules?: string[]; portalCustomer?: string | null }
export interface ManagedUser { id: string; email: string; name: string; role: string; active: boolean; passwordSet: boolean; siteIds: string[]; extraModules: string[]; hiddenModules: string[]; portalCustomer?: string | null; createdAt: string }
export interface AiStatus { available: boolean; enabled: boolean; model: string; models: string[]; canManage: boolean; dailyTokenBudget: number; usedToday: number; pendingApprovals: number }
export interface AiSource { type: string; label: string; module: string }
export interface AiActionRow { id: string; kind: string; summary: string; preview: AiPreview; status: "proposed" | "pending_approval" | "executed" | "cancelled" | "failed" | "rejected"; result: { number?: string } | null; error: string | null; note?: string | null; createdAt: string }
export interface AiPreview { site?: string; effect?: string; supplier?: string; lines?: { sku: string; name?: string; quantity: number; source?: { location: string; before: number; after: number }; destination?: { location: string; before: number; after: number } }[] }
export interface AiStoredMessage { id: number; role: "user" | "assistant"; content: string; tools: { name: string; ok: boolean }[]; sources: AiSource[] }
export type AiEvent =
  | { event: "meta"; data: { conversationId: string; model: string } }
  | { event: "delta"; data: { text: string } }
  | { event: "tool"; data: { name: string; status: "running" | "done" | "failed" } }
  | { event: "action"; data: { id: string; kind: string; summary: string } }
  | { event: "sources"; data: { sources: AiSource[]; toolsUsed: number } }
  | { event: "error"; data: { code: string; message: string } }
  | { event: "done"; data: { usage: { input: number; output: number }; complete: boolean } };
export interface AiChatBody { conversationId?: string; message: string; siteId?: string; path?: string; context?: { kind: string; ref: string } }

export interface WorkflowRow { id: string; name: string; event: string; active: boolean; conditions: { field: string; op: string; value: string | number | (string | number)[] }[]; action: { type: "require_role"; role: string } | { type: "block"; message: string } | { type: "flag"; label: string } }
export interface WorkflowMeta { [event: string]: { label: string; fields: Record<string, "number" | "text"> } }
export interface AutomationEndpoint { id: string; name: string; kind: "conveyor" | "robot" | "pick_to_light" | "generic"; url: string; events: string[]; active: boolean; pending: number; failed: number }
export interface ApiKeyRow { id: string; name: string; prefix: string; scopes: string[]; siteId: string | null; expiresAt: string | null; lastUsedAt: string | null; revokedAt: string | null; createdAt: string }
export interface EdiConfig { host?: string; port?: number; username?: string; hostFingerprint?: string; inboundDir?: string; outboundDir?: string; url?: string; as2From?: string; as2To?: string; encrypt?: boolean; allowUnsigned?: boolean }
export interface EdiProfile { version?: "D96A" | "D01B"; unit?: string; echoBuyerSku?: boolean; gtinQualifier?: string }
export interface EdiPartner {
  id: string; name: string; partnerId: string; partnerQualifier: string; ourId: string; ourQualifier: string; siteId: string; customer: string;
  sendDesadv: boolean; sendOrdrsp: boolean; sendInvoic: boolean; sendContrl: boolean; active: boolean;
  transport: "api" | "sftp" | "as2"; config: EdiConfig; profile: EdiProfile; partnerCert: string | null; ourCert: string | null; hasSecrets: boolean;
}
export type EdiPartnerInput = Omit<EdiPartner, "id" | "hasSecrets"> & { password?: string; privateKey?: string; ourKey?: string }
export interface EdiXref { id: string; partnerId: string | null; partner: string | null; kind: "gtin" | "buyer_sku"; code: string; sku: string; unitsPer: number }
export interface EdiMessageRow { id: string; partner: string | null; direction: "in" | "out"; type: string; reference: string; status: "processed" | "error" | "pending" | "sent" | "acked" | "nacked"; attempts?: number; orderNumber: string | null; error: string | null; createdAt: string }
export interface AutomationDelivery { id: string; endpoint: string; event: string; status: "pending" | "delivered" | "failed"; attempts: number; error: string | null; createdAt: string }
export interface PrintJobRow { id: string; printer: string; status: "queued" | "printing" | "printed" | "failed"; error: string | null; createdAt: string; finishedAt: string | null }
export interface DeviceHealth { battery?: number; charging?: boolean; network?: string; version?: string; online?: boolean }
export interface HandheldRulesDto { confirmLocation: boolean; shortPickReason: boolean; fefo: "off" | "warn" | "block" }
export interface DeviceConfigDto { scanner?: { suffix?: "Enter" | "Tab"; prefix?: string; maxGapMs?: number; minLength?: number }; print?: { mode?: "download" | "browser-print" | "server"; agentUrl?: string; printerId?: string | null }; feedback?: { sound?: boolean; vibrate?: boolean } }
export type DeviceCommand = "reload" | "signout" | "wipe";
export interface DeviceRow { config?: DeviceConfigDto; command?: DeviceCommand | null; health?: DeviceHealth | null; id: string; kind: "handheld" | "printer" | "agent"; agentId?: string | null; name: string; active: boolean; host?: string | null; port?: number | null; siteId: string | null; siteCode: string | null; enrolledAt: string | null; lastSeenAt: string | null; createdAt: string; awaitingEnrollment: boolean }
export interface UserInput { name: string; role: string; siteIds: string[]; extraModules: string[]; hiddenModules: string[]; portalCustomer?: string | null }
export interface ClientTerms { perPickLine: number | null; perUnit: number | null; perCarton: number | null; freightMarkupPct: number | null; taxPct: number | null; minimumCharge: number | null; storagePerPalletDay: number | null; storagePerUnitDay: number | null; minShelfLifeDays: number }
export interface ClientRow { customer: string; products: number; portalUsers: number; terms: ClientTerms | null }
export interface PortalStock { productId: string; sku: string; name: string; onHand: number; reserved: number; available: number; lots: { lot: string; quantity: number; expiresAt: string | null; onHold: boolean }[] }
export interface PortalOrder { id: string; number: string; status: string; createdAt: string; shippedAt: string | null; lines: { sku: string; name: string; quantity: number }[] }
export interface PortalInvoice { number: string; from: string; to: string; lines: { description: string; quantity: number; rate: number; amount: number }[]; subtotal: number; tax: number; total: number; status: string; createdAt: string }
export interface AsOfRow { inventoryId: string; productId: string; sku: string; name: string; locationCode: string; lot: string; total: number; value: number }
export interface MovementRow { key: string; receipts: number; issues: number; net: number; entries: number }

export interface CarrierAddress { name: string; company?: string; street1: string; street2?: string; city: string; postalCode: string; province?: string; country: string; phone?: string; email?: string }
export interface CarrierField { key: string; label: string; secret?: boolean; required?: boolean; placeholder?: string; help?: string }
export interface StokkaShipping { available: boolean; owed: number; terms: { markupPct: number; labelFee: number; monthlyFee: number; creditLimit: number }; usage: { id: string; kind: "label" | "refund"; description: string; price: number; currency: string; invoicedAt: string | null; createdAt: string }[] }
export interface ShippingCompany { tenantId: string; company: string; slug: string; markupPct: number; labelFee: number; monthlyFee: number; creditLimit: number; labelsThisMonth: number; owedUnbilled: number; costUnbilled: number; billedThisMonth: number; costThisMonth: number }
export interface ChannelAccount { id: string; kind: string; name: string; siteId: string; customer: string; active: boolean; syncOrders: boolean; syncStock: boolean; sandbox: boolean; config: Record<string, unknown>; secretKeys: string[]; lastOrderSyncAt: string | null; lastStockSyncAt: string | null; lastError: string | null; imported: number; waiting: number }
export interface ChannelAccountInput { kind: string; name: string; siteId: string; customer: string; active: boolean; syncOrders: boolean; syncStock: boolean; sandbox: boolean; backfillDays?: number; config: Record<string, unknown>; credentials: Record<string, string> }
export interface ChannelIssue { id: string; channel: string; number: string; message: string; updatedAt: string }
export interface CarrierKind { kind: string; label: string; fields: CarrierField[]; canVoid: boolean }
export interface CarrierAccount { id: string; kind: string; name: string; active: boolean; testMode: boolean; connected: boolean; secretKeys: string[]; catalogId: string | null; reviewStatus: "pending" | "approved" | "rejected"; reviewNote: string | null; config: Record<string, unknown> & { sender?: CarrierAddress } }
export interface CarrierAccountInput { kind: string; catalogId?: string; name: string; active: boolean; testMode: boolean; sender: CarrierAddress; config: Record<string, unknown>; credentials: Record<string, string> }
export interface LiveRequest { orderId: string; parcels: { cartonCode: string; weightKg: number; lengthCm?: number; widthCm?: number; heightCm?: number; items: { productId: string; quantity: number }[] }[]; shipTo?: CarrierAddress }
export interface CarrierRequest { id: string; company: string; companySlug: string; name: string; catalogId: string | null; config: Record<string, unknown> & { sender?: CarrierAddress }; status: "pending" | "approved" | "rejected"; note: string | null; submittedAt: string | null; reviewedAt: string | null; reviewedBy: string | null }
export interface CarrierRateResult { accountId: string; carrier: string; kind: string; error: string | null; rates: { service: string; serviceName: string; cost: number; currency: string; transitDays: number | null; estimated: boolean; needsServicePoint?: boolean; pointCarrier?: string }[] }
export interface PickWaveRow { id: string; number: string; kind: "batch" | "putwall"; status: "open" | "completed" | "cancelled"; createdAt: string; orders: number; ordersDone: number; units: number; picked: number }
export interface PickWaveLine { inventoryId: string; productId: string; sku: string; barcode: string | null; name: string; uom: string; location: string; zone: string; step: number; quantity: number; picked: number; parts: { order: string; slot: number | null; quantity: number; picked: number }[] }
export interface PickWaveOrder { taskId: string; order: string; customer: string; slot: number | null; status: string; lines: { productId: string; sku: string; barcode: string | null; name: string; quantity: number; picked: number; sorted: number }[] }
export interface PickWaveDetail { wave: { id: string; number: string; kind: "batch" | "putwall"; status: string }; lines: PickWaveLine[]; orders: PickWaveOrder[]; zones: { zone: string; units: number; picked: number; assigneeKey: string | null; assigneeName: string | null }[] }
export interface SlotMove { productId: string; sku: string; name: string; abc: string; fromLocationId: string; from: string; toLocationId: string; to: string; quantity: number; leftBehind?: number; fromCost: number; toCost: number }
export interface SlotProposal { id: string; kind: "promote" | "improve" | "swap" | "demote"; savingM: number; reason: string; moves: SlotMove[] }
export interface SlotClass { productId: string; sku: string; name: string; abc: "A" | "B" | "C" | "D"; picks: number; units: number; share: number; locationId: string | null; location: string | null; cost: number | null }
export interface SlottingPlan { days: number; basis: "floor_plan" | "location_codes"; classes: SlotClass[]; proposals: SlotProposal[]; pairs?: { a: string; b: string; skuA: string; skuB: string; orders: number; nowM: number; afterM: number }[]; currentM: number; savedM: number; proposedM: number; savedPerDay: number }
export interface SlotOpenGroup { key: string; transferId: string; status: string; moves: { sku: string; from: string; to: string; quantity: number }[] }
export interface SlotQuery { days: number; maxMoves: number; minSaving: number; mode?: "flat" | "recent" | "seasonal"; affinity?: number }
export interface CrossMatch { orderId: string; number: string; customer: string; priority: string; units: number; incomingUnits: number; lines: { productId: string; sku: string; quantity: number; fromIncoming: number }[] }
export interface CrossPreview { lines: { lineId: string; productId: string; sku: string; name: string; remaining: number }[]; matches: CrossMatch[]; coveredUnits: number; incomingUnits: number }
export interface CrossResult { status: string; received: number; replayed: boolean; location?: string; orders: { orderId: string; number: string; units: number }[]; skipped: { number: string; reason: string }[]; leftInLocation: number }
export interface CrossOverview { opportunities: { id: string; number: string; supplier: string; status: string; expectedAt: string | null; orders: number; units: number; incomingUnits: number; next: string[] }[]; last30Days: { orders: number; units: number }; recent: { at: string; inbound: string; order: string; sku: string; quantity: number }[] }
export type DockHours = Record<string, [string, string][]>
export interface DockRules { timezone: string; hours: DockHours; slotMinutes: number; leadHours: number; maxDaysAhead: number; graceMinutes: number; freeMinutes: number; notifyEmail: string; alertDetention: boolean }
export interface DockClosure { id: string; day: string; label: string; from: string | null; to: string | null }
export interface DockDoor { id: string; code: string; status: string; direction: "both" | "inbound" | "outbound" }
export interface DockAppt { id: string; number: string; door: string; direction: string; carrier: string; ref: string | null; start: string; end: string; status: string; plate: string; driver: string; pallets: number; contactName: string; bookedBy: string; checkedInAt: string | null; dockedAt: string | null; completedAt: string | null }
export interface DockSlot { start: string; end: string; freeDoors: number }
export interface YardRow { id: string; number: string; door: string; direction: string; carrier: string; ref: string | null; start: string; end: string; status: string; plate: string; driver: string; trailer: string; yardSpot: string; pallets: number; contactName: string; contactPhone: string; bookedBy: string; checkedInAt: string | null; dockedAt: string | null; completedAt: string | null; detentionAlertedAt?: string | null; inbound: string | null; waitMin: number | null; onSiteMin: number | null; lateMin: number | null }
export interface DockYard { date: string; freeMinutes: number; expected: YardRow[]; atGate: YardRow[]; atDoor: YardRow[]; done: YardRow[]; missed: YardRow[] }
export interface DockMetrics { days: number; doors: number; totals: { booked: number; completed: number; noShows: number; cancelled: number; arrived: number; onTimePct: number | null; noShowPct: number | null; detentionMin: number; utilisationPct: number | null }; carriers: { carrier: string; booked: number; completed: number; noShows: number; cancelled: number; onTime: number; arrived: number; avgWaitMin: number; avgOnSiteMin: number; detentionMin: number }[] }
export interface TrackingLink { enabled: boolean; url: string | null; subscribers: number; customerEmail: string | null; voided: boolean }
export interface PublicTracking {
  company: string; number: string; order: string; carrier: string; service: string; voided: boolean; status: string; createdAt: string; checkedAt: string | null;
  estimatedDelivery: string | null; deliveredAt: string | null; destination: { city: string | null; country: string | null } | null;
  parcels: { seq: number; tracking: string; url: string | null }[];
  events: { tracking: string; status: string; description: string; location: string | null; occurredAt: string }[]; canFollow: boolean;
}
export interface DockLink { id: string; label: string; carrier: string; direction: "inbound" | "outbound" | "both"; active: boolean; maxOpen: number; open: number; createdAt: string; lastUsedAt: string | null }
export interface PublicDockInfo { company: string; site: string; carrier: string; direction: "inbound" | "outbound" | "both"; rules: { slotMinutes: number; hours: DockHours; leadHours: number; maxDaysAhead: number; timezone: string } }
export interface PublicBooking { start: string; slots?: number; direction?: "inbound" | "outbound"; carrier?: string; contactName?: string; contactEmail?: string; contactPhone?: string; plate?: string; driver?: string; pallets?: number; ref?: string; notes?: string }
export interface ServicePoint { id: string; name: string; street: string; postalCode: string; city: string; distanceM: number | null }


export interface NetSite { id: string; code: string; name: string; skus: number; units: number; reserved: number; held: number; capacity: number; locations: number; openOrders: number; openInbound: number; belowMin: number; incoming: number; outgoing: number; toShip: number; value: number | null }
export interface NetCell { siteId: string; onHand: number; reserved: number; free: number; held: number; inTransitIn: number }
export interface NetProduct { id: string; sku: string; name: string; minStock: number; maxStock: number; unitCost: number; total: number; sites: NetCell[] }
export interface NetSuggestion { productId: string; sku: string; name: string; fromSiteId: string; toSiteId: string; quantity: number; shortBy: number }
export interface SiteTransferLine { id: string; productId: string; sku: string; name: string; quantity: number; shipped: number; received: number; damaged: number; missing: number; lots: { lot: string; expiresAt: string | null; quantity: number }[] }
export interface SiteTransfer { id: string; number: string; status: "requested" | "in_transit" | "received" | "cancelled"; reason: string; carrier: string; tracking: string; createdAt: string; shippedAt: string | null; receivedAt: string | null; cancelledAt: string | null; fromSiteId: string; fromCode: string; fromName: string; toSiteId: string; toCode: string; toName: string; requestedBy: string | null; shippedBy: string | null; receivedBy: string | null; lines: SiteTransferLine[] }
export interface CompanyAccount { userId: string; tenantId: string; slug: string; company: string; email?: string; name?: string; role: string; current: boolean }
export interface CompanySummary extends CompanyAccount { sites: number; skus: number; units: number; openOrders: number; openInbound: number; belowMin: number; inTransit: number; value: number | null }

export function createApi({ baseUrl = "/api", fetch: f = (...a) => fetch(...a) }: ApiOptions = {}) {
  async function send(method: string, path: string, body: unknown, locale: string, accountKey?: string): Promise<Response> {
    // On the handheld screens the request says so, and carries this device's key, so the server can refuse a switched-off device.
    const headers: Record<string, string> = { "x-locale": locale };
    if (accountKey) headers["x-stokka-account"] = accountKey;
    if (body !== undefined) headers["content-type"] = "application/json";
    if (typeof location !== "undefined" && location.pathname.startsWith("/handheld")) {
      headers["x-client"] = "handheld";
      const d = deviceIdentity();
      if (d && !path.startsWith("/devices/enroll")) { headers["x-device-id"] = d.id; headers["x-device-token"] = d.token; }
    }
    return f(`${baseUrl}${path}`, {
      method, credentials: "include",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }
  async function call<T>(method: string, path: string, body?: unknown, accountKey?: string): Promise<T> {
    let res: Response;
    try {
      res = await send(method, path, body, getLocale(), accountKey);
    } catch (e) {
      // No network: keep a write that is safe to repeat and send it when the connection returns.
      if (looksOffline(e) && isQueueable(method, path, body)) {
        if (enqueue({ method, path, body, locale: getLocale() })) return { queued: true } as T;
        // Not saved: say so plainly, so nobody carries on believing the scan was kept.
        throw new ApiError(507, "storage_full", "There is no connection and this device could not keep the change (storage full, or nobody signed in). Do not continue; free space or reconnect.");
      }
      throw e;
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      if (data.error === "device_locked" && typeof window !== "undefined") window.dispatchEvent(new Event("wms:device-locked"));
      throw new ApiError(res.status, data.error ?? "error", data.message ?? res.statusText);
    }
    return data as T;
  }
  /** Replays queued calls. */
  const replay = (c: QueuedCall) => send(c.method, c.path, c.body, c.locale, c.by).then(async (r) => {
    const d = (await r.json().catch(() => ({}))) as { message?: string };
    return { ok: r.ok, status: r.status, message: d.message };
  });
  const site = (id: string) => `/sites/${id}`;
  /** A fresh key per user action; a network retry of the same action must reuse it. */
  const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  return {
    newKey,
    replay,
    login: async (tenant: string, email: string, password: string, code?: string): Promise<ApiUser> => {
      const r = await call<{ mfaRequired?: boolean }>("POST", "/auth/login", { tenant, email, password });
      if (r.mfaRequired) {
        if (!code) throw new ApiError(401, "mfa_code_needed", "Enter the code from your authenticator app.");
        await call("POST", "/auth/mfa/verify", { code });
      }
      return call<ApiUser>("GET", "/auth/me");
    },
    auditIntegrity: () => call<{ ok: boolean; tenants: number; seals: number; rowsChecked: number; unsealedRows: number; problems: { kind: string; detail: string }[] }>("GET", "/diagnostics/audit-integrity"),
    mfaStatus: () => call<{ available: boolean; eligible: boolean; enabled: boolean; verified: boolean; requiredForAdmins: boolean; recoveryCodesLeft: number }>("GET", "/auth/mfa"),
    mfaEnroll: () => call<{ secret: string; otpauthUri: string }>("POST", "/auth/mfa/enroll"),
    mfaConfirm: (code: string) => call<{ ok: boolean; recoveryCodes: string[] }>("POST", "/auth/mfa/confirm", { code }),
    mfaVerify: (code: string) => call<{ ok: boolean }>("POST", "/auth/mfa/verify", { code }),
    mfaDisable: (code: string) => call<{ ok: boolean }>("POST", "/auth/mfa/disable", { code }),
    mfaRecoveryCodes: (code: string) => call<{ recoveryCodes: string[] }>("POST", "/auth/mfa/recovery-codes", { code }),
    forgotPassword: (tenant: string, email: string) => call<{ ok: boolean }>("POST", "/auth/forgot", { tenant, email }),
    resetPassword: (token: string, password: string) => call<{ ok: boolean }>("POST", "/auth/reset", { token, password }),
    testEmail: () => call<{ ok: boolean }>("POST", "/admin/test-email"),
    layout: (siteId: string) => call<{ layout: { widthM: number; heightM: number; gridM: number; revision: number }; items: Record<string, unknown>[]; placements: { locationId: string; itemId: string; bay: number; level: number }[]; background: { x: number; y: number; w: number; h: number; opacity: number; version: number } | null }>("GET", `${site(siteId)}/layout`),
    saveLayout: (siteId: string, b: { revision: number; widthM: number; heightM: number; gridM: number; items: unknown[]; background?: { x: number; y: number; w: number; h: number; opacity: number } }) => call<{ revision: number; unplaced: number }>("PUT", `${site(siteId)}/layout`, b),
    generateLocations: (siteId: string, itemIds: string[]) => call<{ created: number; adopted: number; racks: number }>("POST", `${site(siteId)}/layout/generate-locations`, { itemIds }),
    uploadBackground: (siteId: string, b: { mime: string; data: string; aspect: number }) => call<{ ok: boolean }>("PUT", `${site(siteId)}/layout/background`, b),
    removeBackground: (siteId: string) => call<{ ok: boolean }>("DELETE", `${site(siteId)}/layout/background`),
    backgroundUrl: (siteId: string, version: number) => `${baseUrl}${site(siteId)}/layout/background?v=${version}`,
    layoutActivity: (siteId: string, days = 30) => call<{ days: number; locations: { locationId: string; units: number; lines: number }[] }>("GET", `${site(siteId)}/layout/activity?days=${days}`),
    generateRackLocations: (siteId: string, itemId: string) => call<{ created: number; adopted: number; alreadyThere: number }>("POST", `${site(siteId)}/layout/racks/${itemId}/locations`),
    placeLocation: (siteId: string, b: { locationId: string; itemId: string | null; bay?: number; level?: number }) => call<{ ok: boolean }>("POST", `${site(siteId)}/layout/placements`, b),
    aiStatus: () => call<AiStatus>("GET", "/ai/status"),
    aiSettings: (b: { enabled?: boolean; model?: string | null; dailyTokenBudget?: number | null }) => call<{ ok: boolean }>("PUT", "/ai/settings", b),
    aiUsage: () => call<{ days: { day: string; messages: number; inputTokens: number; outputTokens: number; costUsd: number | null }[]; users: { name: string; messages: number; tokens: number }[]; note: string }>("GET", "/ai/usage"),
    aiConversations: () => call<{ conversations: { id: string; title: string; updatedAt: string }[] }>("GET", "/ai/conversations"),
    aiConversation: (id: string) => call<{ conversation: { id: string; title: string }; messages: AiStoredMessage[]; actions: AiActionRow[] }>("GET", `/ai/conversations/${id}`),
    aiDeleteConversation: (id: string) => call<{ ok: boolean }>("DELETE", `/ai/conversations/${id}`),
    aiConfirm: (id: string) => call<{ ok: boolean; status: "pending_approval" | "executed"; result?: { number?: string; kind: string } }>("POST", `/ai/actions/${id}/confirm`),
    aiApprovals: () => call<{ approvals: { id: string; kind: string; summary: string; preview: AiPreview; submittedAt: string; requestedBy: string; site: string }[] }>("GET", "/ai/approvals"),
    aiApprove: (id: string) => call<{ ok: boolean; result: { number?: string } }>("POST", `/ai/actions/${id}/approve`),
    aiReject: (id: string, note?: string) => call<{ ok: boolean }>("POST", `/ai/actions/${id}/reject`, { note }),
    aiCancel: (id: string) => call<{ ok: boolean }>("POST", `/ai/actions/${id}/cancel`),
    /** Sends a question and reports each server-sent event as it arrives. Resolves when the stream ends. */
    aiChat: async (body: AiChatBody, onEvent: (e: AiEvent) => void, signal?: AbortSignal): Promise<void> => {
      const res = await f(`${baseUrl}/ai/chat`, { method: "POST", credentials: "include", signal, headers: { "content-type": "application/json", "x-locale": getLocale() }, body: JSON.stringify(body) });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => ({} as { error?: string; message?: string }));
        throw new ApiError(res.status, data.error ?? "error", data.message ?? res.statusText);
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.+)$/m.exec(block)?.[1], data = /^data: (.+)$/m.exec(block)?.[1];
          if (ev && data) { try { onEvent({ event: ev, data: JSON.parse(data) } as AiEvent); } catch { /* ignore a broken block */ } }
        }
      }
    },
    devices: () => call<{ devices: DeviceRow[] }>("GET", "/devices"),
    createDevice: (b: { kind: "handheld" | "printer" | "agent"; name: string; siteId?: string | null; agentId?: string | null; host?: string; port?: number }) => call<{ id: string; enrollmentCode?: string; expiresInMinutes?: number }>("POST", "/devices", b),
    updateDevice: (id: string, b: { name?: string; active?: boolean; siteId?: string | null; agentId?: string | null; host?: string; port?: number }) => call<{ ok: boolean }>("PATCH", `/devices/${id}`, b),
    deleteDevice: (id: string) => call<{ ok: boolean }>("DELETE", `/devices/${id}`),
    reenrollDevice: (id: string) => call<{ enrollmentCode: string; expiresInMinutes: number }>("POST", `/devices/${id}/enrollment`),
    enrollDevice: (code: string) => call<{ deviceId: string; name: string; token: string }>("POST", "/devices/enroll", { code }),
    deviceHeartbeat: (deviceId: string, token: string, health?: DeviceHealth, ack?: DeviceCommand) => call<{ active: boolean; name?: string; reason?: string; config?: DeviceConfigDto; command?: DeviceCommand | null }>("POST", "/devices/heartbeat", { deviceId, token, ...(health ? { health } : {}), ...(ack ? { ack } : {}) }),
    setDeviceConfig: (id: string, b: DeviceConfigDto) => call<{ ok: boolean }>("PUT", `/devices/${id}/config`, b),
    sendDeviceCommand: (id: string, command: DeviceCommand | null) => call<{ ok: boolean }>("POST", `/devices/${id}/command`, { command }),
    printOnDevice: (id: string, zpl: string) => call<{ ok: boolean; queued?: boolean; jobId?: string }>("POST", `/devices/${id}/print`, { zpl }),
    printJobs: () => call<{ jobs: PrintJobRow[] }>("GET", "/devices/print-jobs"),
    devicePolicy: () => call<{ requireEnrolledHandhelds: boolean; operatorsNeedDevice: boolean; rules: HandheldRulesDto }>("GET", "/device-policy"),
    setDevicePolicy: (b: { requireEnrolledHandhelds?: boolean; operatorsNeedDevice?: boolean; rules?: Partial<HandheldRulesDto> }) => call<{ ok: boolean }>("PUT", "/device-policy", b),
    logout: () => call<{ ok: boolean }>("POST", "/auth/logout"),
    users: () => call<{ users: ManagedUser[] }>("GET", "/users"),
    inviteUser: (b: UserInput & { email: string }) => call<{ id: string; mailSent: boolean; mailProblem?: string }>("POST", "/users", b),
    updateUser: (id: string, b: Partial<UserInput> & { active?: boolean }) => call<{ ok: boolean }>("PATCH", `/users/${id}`, b),
    resendInvite: (id: string) => call<{ ok: boolean }>("POST", `/users/${id}/invite`),
    me: () => call<ApiUser>("GET", "/auth/me"),
    sites: () => call<{ sites: { id: string; code: string; name: string }[] }>("GET", "/sites"),
    siteLocations: (siteId: string) => call<{ locations: Record<string, unknown>[] }>("GET", `${site(siteId)}/locations`),
    products: () => call<{ products: Record<string, unknown>[] }>("GET", "/products"),
    inventory: (siteId: string) => call<{ inventory: Record<string, unknown>[] }>("GET", `${site(siteId)}/inventory`),
    ledger: (siteId: string, limit = 100) => call<{ entries: Record<string, unknown>[] }>("GET", `${site(siteId)}/ledger?limit=${limit}`),
    moveStock: (siteId: string, m: { productId: string; locationId: string; delta: number; reason: string; lot?: string; ref?: string; idempotencyKey?: string }) =>
      call("POST", `${site(siteId)}/stock/movements`, { idempotencyKey: newKey(), ...m }),
    receive: (siteId: string, inboundId: string, lines: { lineId: string; locationId: string; quantity: number; lot?: string }[], idempotencyKey = newKey()) =>
      call<{ status: string }>("POST", `${site(siteId)}/inbound/${inboundId}/receive`, { idempotencyKey, lines }),
    inbound: (siteId: string) => call<{ inbound: Record<string, unknown>[] }>("GET", `${site(siteId)}/inbound`),
    createInbound: (siteId: string, b: { number: string; poNumber?: string; supplier?: string; expectedAt?: string; lines: { productId: string; quantity: number }[] }, idempotencyKey = newKey()) => call<{ id: string }>("POST", `${site(siteId)}/inbound`, { idempotencyKey, ...b }),
    createOrder: (siteId: string, b: { number: string; customer?: string; lines: { productId: string; quantity: number }[] }, idempotencyKey = newKey()) => call<{ id: string }>("POST", `${site(siteId)}/orders`, { idempotencyKey, ...b }),
    orders: (siteId: string) => call<{ orders: Record<string, unknown>[] }>("GET", `${site(siteId)}/orders`),
    orderAction: (siteId: string, id: string, action: "allocate" | "pick" | "ship" | "cancel") => call<{ status: string }>("POST", `${site(siteId)}/orders/${id}/${action}`),
    transfer: (siteId: string, t: { inventoryId: string; toLocationId: string; quantity: number }) => call("POST", `${site(siteId)}/transfers`, { idempotencyKey: newKey(), ...t }),
    setHold: (siteId: string, inventoryId: string, hold: string | null, reason: string) => call("POST", `${site(siteId)}/inventory/${inventoryId}/hold`, { hold, reason }),
    transferOrders: (siteId: string) => call<{ transfers: Record<string, unknown>[] }>("GET", `${site(siteId)}/transfer-orders`),
    createTransferOrder: (siteId: string, b: { number: string; type: string; fromLocationId: string; toLocationId: string; reason: string; lines: { productId: string; quantity: number }[] }) => call<{ id: string }>("POST", `${site(siteId)}/transfer-orders`, b),
    transferStatus: (siteId: string, id: string, status: "in_transit" | "completed" | "cancelled") => call("POST", `${site(siteId)}/transfer-orders/${id}/status`, { status }),
    requestAdjustment: (siteId: string, b: { inventoryId: string; delta: number; reason: string }, idempotencyKey = newKey()) => call<{ id: string }>("POST", `${site(siteId)}/adjustments`, { idempotencyKey, kind: "adjustment", ...b }),
    rmas: (siteId: string) => call<{ returns: Record<string, unknown>[] }>("GET", `${site(siteId)}/rma`),
    createRma: (siteId: string, b: { number: string; orderNumber: string; customer: string; reason: string; lines: { productId: string; quantity: number; unitPrice: number }[] }, idempotencyKey = newKey()) => call<{ id: string }>("POST", `${site(siteId)}/rma`, { idempotencyKey, ...b }),
    reviewRma: (siteId: string, id: string, decision: "authorized" | "rejected") => call("POST", `${site(siteId)}/rma/${id}/review`, { decision }),
    receiveRma: (siteId: string, id: string, lines: { productId: string; receivedQty: number; disposition: string; locationId?: string }[], idempotencyKey = newKey()) => call("POST", `${site(siteId)}/rma/${id}/receive`, { idempotencyKey, lines }),
    counts: (siteId: string) => call<{ counts: Record<string, unknown>[] }>("GET", `${site(siteId)}/counts`),
    createCount: (siteId: string, b: { number: string; name: string; scope: string; scheduledFor?: string; inventoryIds: string[] }) => call<{ id: string }>("POST", `${site(siteId)}/counts`, b),
    countAction: (siteId: string, id: string, action: "start" | "submit" | "approve" | "recount" | "cancel") => call<{ status: string }>("POST", `${site(siteId)}/counts/${id}/${action}`),
    recordCount: (siteId: string, id: string, inventoryId: string, counted: number | null) => call("POST", `${site(siteId)}/counts/${id}/record`, { inventoryId, counted }),
    shipments: (siteId: string) => call<{ shipments: Record<string, unknown>[] }>("GET", `${site(siteId)}/shipments`),
    createShipment: (siteId: string, b: { number: string; orderId: string; carrier: string; service: string; cost: number; transitDays: number; cartons: { cartonCode: string; weightKg: number; tracking: string; items: { productId: string; quantity: number }[] }[] }) => call<{ id: string }>("POST", `${site(siteId)}/shipments`, b),
    voidShipment: (siteId: string, id: string, localOnly = false) => call<{ status: string; carrierNote: string | null }>("POST", `${site(siteId)}/shipments/${id}/void`, { localOnly }),
    platformMe: () => call<{ reviewer: boolean }>("GET", "/platform/me"),
    platformCarrierRequests: (status?: string) => call<{ requests: CarrierRequest[] }>("GET", `/platform/carrier-requests${status ? `?status=${status}` : ""}`),
    reviewCarrierRequest: (id: string, decision: "approve" | "reject", note?: string) => call<{ status: string }>("POST", `/platform/carrier-requests/${id}/review`, { decision, note }),
    stokkaShipping: () => call<StokkaShipping>("GET", "/shipping/stokka"),
    platformShipping: () => call<{ companies: ShippingCompany[] }>("GET", "/platform/shipping"),
    setShippingTerms: (tenantId: string, b: { markupPct: number; labelFee: number; monthlyFee: number; creditLimit: number }) => call<{ ok: boolean }>("PUT", `/platform/shipping/${tenantId}/terms`, b),
    markShippingInvoiced: (tenantId: string) => call<{ marked: number }>("POST", `/platform/shipping/${tenantId}/invoiced`, {}),
    channelKinds: () => call<{ kinds: CarrierKind[] }>("GET", "/channels/kinds"),
    channelAccounts: () => call<{ accounts: ChannelAccount[] }>("GET", "/channels/accounts"),
    saveChannelAccount: (id: string | null, body: ChannelAccountInput) => (id ? call<{ ok: boolean }>("PUT", `/channels/accounts/${id}`, body) : call<{ id: string }>("POST", "/channels/accounts", body)),
    deleteChannelAccount: (id: string) => call<{ ok: boolean }>("DELETE", `/channels/accounts/${id}`),
    testChannelAccount: (id: string) => call<{ ok: boolean; message: string }>("POST", `/channels/accounts/${id}/test`),
    syncChannelAccount: (id: string) => call<{ imported: number; waiting: number; stockSent: number; stockFailed: number; error: string | null }>("POST", `/channels/accounts/${id}/sync`),
    channelIssues: () => call<{ issues: ChannelIssue[] }>("GET", "/channels/issues"),
    dismissChannelIssue: (id: string) => call<{ ok: boolean }>("DELETE", `/channels/issues/${id}`),
    carrierKinds: () => call<{ kinds: CarrierKind[] }>("GET", "/carriers/kinds"),
    carrierAccounts: () => call<{ accounts: CarrierAccount[] }>("GET", "/carriers/accounts"),
    saveCarrierAccount: (id: string | null, body: CarrierAccountInput) => (id ? call<{ ok: boolean; reviewStatus: string }>("PUT", `/carriers/accounts/${id}`, body) : call<{ id: string; reviewStatus: string }>("POST", "/carriers/accounts", body)),
    deleteCarrierAccount: (id: string) => call<{ ok: boolean }>("DELETE", `/carriers/accounts/${id}`),
    testCarrierAccount: (id: string) => call<{ ok: boolean; message: string }>("POST", `/carriers/accounts/${id}/test`),
    carrierRates: (siteId: string, body: LiveRequest) => call<{ shipTo: CarrierAddress; results: CarrierRateResult[] }>("POST", `${site(siteId)}/carriers/rates`, body),
    servicePoints: (siteId: string, body: { accountId: string; carrier: string; country: string; postalCode: string }) => call<{ points: ServicePoint[] }>("POST", `${site(siteId)}/carriers/service-points`, body),
    buyLiveLabel: (siteId: string, body: LiveRequest & { accountId: string; service: string; servicePoint?: string }) => call<{ id: string; trackings: string[] }>("POST", `${site(siteId)}/shipments/live`, body),
    trackShipment: (siteId: string, id: string) => call<{ trackingStatus: string; events: { tracking: string; status: string; description: string; location: string | null; occurredAt: string }[]; note?: string }>("POST", `${site(siteId)}/shipments/${id}/track`),
    labelUrl: (siteId: string, id: string, carton = 1) => `${baseUrl}${site(siteId)}/shipments/${id}/label?carton=${carton}`,
    appointments: (siteId: string) => call<{ appointments: Record<string, unknown>[] }>("GET", `${site(siteId)}/dock-appointments`),
    bookAppointment: (siteId: string, b: { number: string; doorId: string; direction: string; carrier: string; ref?: string; start: string; end: string }) => call<{ id: string }>("POST", `${site(siteId)}/dock-appointments`, b),
    appointmentStatus: (siteId: string, id: string, status: string) => call("POST", `${site(siteId)}/dock-appointments/${id}/status`, { status }),
    inspections: (siteId: string) => call<{ inspections: Record<string, unknown>[] }>("GET", `${site(siteId)}/inspections`),
    openInspection: (siteId: string, b: { number: string; inventoryId: string; kind: string; notes?: string }) => call<{ id: string }>("POST", `${site(siteId)}/inspections`, b),
    recordInspection: (siteId: string, id: string, b: { defects: number; critical: boolean; notes?: string }) => call("POST", `${site(siteId)}/inspections/${id}/record`, b),
    rateCard: () => call<{ rateCard: Record<string, number> }>("GET", "/billing/rate-card"),
    saveRateCard: (b: Record<string, number>) => call("PUT", "/billing/rate-card", b),
    invoices: () => call<{ invoices: Record<string, unknown>[] }>("GET", "/invoices"),
    issueInvoice: (b: { customer: string; from: string; to: string }) => call<{ id: string; number: string; total: number }>("POST", "/invoices", b),
    invoiceStatus: (id: string, status: "paid" | "void") => call("POST", `/invoices/${id}/status`, { status }),
    documents: (siteId: string) => call<{ documents: Record<string, unknown>[] }>("GET", `${site(siteId)}/documents`),
    uploadDocument: (siteId: string, b: { name: string; mime: string; kind: string; ref: string; data: string }) => call<{ id: string; number: string }>("POST", `${site(siteId)}/documents`, b),
    deleteDocument: (id: string) => call("DELETE", `/documents/${id}`),
    saveProduct: (id: string, b: Record<string, unknown>) => call("PUT", `/products/${id}`, b),
    createProduct: (b: Record<string, unknown>) => call("POST", "/products", b),
    importProducts: (rows: Record<string, unknown>[]) => call<{ created: number; updated: number }>("POST", "/products/import", { rows }),
    locationStatus: (siteId: string, id: string, status: string) => call("POST", `${site(siteId)}/locations/${id}/status`, { status }),
    recall: (siteId: string, lot: string, reason: string) => call<{ held: number }>("POST", `${site(siteId)}/recall`, { lot, reason }),
    quarantineExpired: (siteId: string) => call<{ held: number }>("POST", `${site(siteId)}/quarantine-expired`),
    rules: () => call<{ rules: Record<string, unknown> | null }>("GET", "/rules"),
    saveRules: (b: unknown) => call("PUT", "/rules", b),
    master: (kind: "supplier" | "customer" | "employee") => call<{ records: Record<string, unknown>[] }>("GET", `/master/${kind}`),
    saveMaster: (kind: "supplier" | "customer" | "employee", key: string, b: unknown) => call("PUT", `/master/${kind}/${encodeURIComponent(key)}`, b),
    lpns: (siteId: string) => call<{ lpns: Record<string, unknown>[] }>("GET", `${site(siteId)}/lpns`),
    generateLpns: (siteId: string, idempotencyKey = newKey()) => call<{ created: number }>("POST", `${site(siteId)}/lpns/generate`, { idempotencyKey }),
    moveLpn: (siteId: string, id: string, locationId: string, idempotencyKey = newKey()) => call("POST", `${site(siteId)}/lpns/${id}/move`, { idempotencyKey, locationId }),
    splitLpn: (siteId: string, id: string, quantity: number, idempotencyKey = newKey()) => call("POST", `${site(siteId)}/lpns/${id}/split`, { idempotencyKey, quantity }),
    mergeLpns: (siteId: string, ids: string[], idempotencyKey = newKey()) => call("POST", `${site(siteId)}/lpns/merge`, { idempotencyKey, ids }),
    pickWaves: (siteId: string) => call<{ waves: PickWaveRow[] }>("GET", `${site(siteId)}/pick-waves`),
    pickWaveEligible: (siteId: string, f: { minPriority?: string; carrier?: string; customer?: string } = {}) => call<{ orders: { orderId: string; orderNumber: string; customer: string; priority: string; carrier: string; units: number; locations: number }[] }>("GET", `${site(siteId)}/pick-waves/eligible${Object.entries(f).filter(([, v]) => v).length ? "?" + new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString() : ""}`),
    createPickWave: (siteId: string, b: { kind: "batch" | "putwall"; orderIds?: string[]; maxOrders?: number; minPriority?: string; carrier?: string; customer?: string }) => call<{ id: string; number: string; orders: number }>("POST", `${site(siteId)}/pick-waves`, b),
    pickWave: (siteId: string, id: string) => call<PickWaveDetail>("GET", `${site(siteId)}/pick-waves/${id}`),
    pickWaveLine: (siteId: string, id: string, b: { inventoryId: string; quantity: number; key?: string; shortReason?: "not_found" | "damaged" | "location_empty" | "other" }) => call<{ picked: number }>("POST", `${site(siteId)}/pick-waves/${id}/pick`, b),
    sortPickWave: (siteId: string, id: string, b: { taskId: string; productId: string; quantity?: number }) => call<{ slot: number | null; orderComplete: boolean }>("POST", `${site(siteId)}/pick-waves/${id}/sort`, b),
    claimPickWaveZone: (siteId: string, id: string, b: { zone: string; key: string; name: string }) => call("POST", `${site(siteId)}/pick-waves/${id}/zones`, b),
    cancelPickWave: (siteId: string, id: string) => call("POST", `${site(siteId)}/pick-waves/${id}/cancel`),
    slotting: (siteId: string, q: SlotQuery) => call<SlottingPlan>("GET", `${site(siteId)}/slotting?days=${q.days}&maxMoves=${q.maxMoves}&minSaving=${q.minSaving}&mode=${q.mode ?? "recent"}&affinity=${q.affinity ?? 1}`),
    crossDockPreview: (siteId: string, inboundId: string) => call<CrossPreview>("GET", `${site(siteId)}/inbound/${inboundId}/crossdock`),
    crossDockOverview: (siteId: string) => call<CrossOverview>("GET", `${site(siteId)}/crossdock`),
    crossDock: (siteId: string, inboundId: string, b: { locationId: string; lines: { lineId: string; quantity: number; lot?: string }[]; orderIds?: string[] }, idempotencyKey = newKey()) => call<CrossResult>("POST", `${site(siteId)}/inbound/${inboundId}/crossdock`, { idempotencyKey, ...b }),
    dockSettings: (siteId: string) => call<{ settings: DockRules; mailConfigured: boolean }>("GET", `${site(siteId)}/dock-settings`),
    saveDockSettings: (siteId: string, b: DockRules) => call<{ settings: DockRules }>("PUT", `${site(siteId)}/dock-settings`, b),
    dockSlots: (siteId: string, date: string, slots = 1, direction?: "inbound" | "outbound") => call<{ slots: DockSlot[]; slotMinutes: number; timezone: string }>("GET", `${site(siteId)}/dock-slots?date=${date}&slots=${slots}${direction ? `&direction=${direction}` : ""}`),
    dockClosures: (siteId: string) => call<{ closures: DockClosure[] }>("GET", `${site(siteId)}/dock-closures`),
    addDockClosure: (siteId: string, b: { day: string; label?: string; from?: string; to?: string }) => call<{ id: string }>("POST", `${site(siteId)}/dock-closures`, b),
    removeDockClosure: (siteId: string, id: string) => call("DELETE", `${site(siteId)}/dock-closures/${id}`),
    addDockHolidays: (siteId: string, year: number) => call<{ added: number }>("POST", `${site(siteId)}/dock-closures/holidays`, { year }),
    dockDoors: (siteId: string) => call<{ doors: DockDoor[] }>("GET", `${site(siteId)}/dock-doors`),
    setDockDoor: (siteId: string, id: string, direction: DockDoor["direction"]) => call("PUT", `${site(siteId)}/dock-doors/${id}`, { direction }),
    dockAppointments: (siteId: string, q: { when?: string; status?: string; q?: string } = {}) => call<{ appointments: DockAppt[] }>("GET", `${site(siteId)}/dock-appointments?when=${q.when ?? "all"}${q.status ? `&status=${q.status}` : ""}${q.q ? `&q=${encodeURIComponent(q.q)}` : ""}`),
    dockBook: (siteId: string, b: { start: string; slots?: number; direction: "inbound" | "outbound"; carrier: string; inboundNumber?: string; plate?: string; driver?: string; pallets?: number; contactName?: string; contactEmail?: string; contactPhone?: string }) => call<{ id: string; number: string; door: string }>("POST", `${site(siteId)}/dock-bookings`, b),
    dockReschedule: (siteId: string, id: string, b: { start: string; slots?: number }) => call<{ number: string; door: string }>("POST", `${site(siteId)}/dock-appointments/${id}/reschedule`, b),
    dockCheckIn: (siteId: string, id: string, b: { plate?: string; driver?: string; trailer?: string; yardSpot?: string }) => call("POST", `${site(siteId)}/dock-appointments/${id}/check-in`, b),
    dockDock: (siteId: string, id: string, doorId?: string) => call("POST", `${site(siteId)}/dock-appointments/${id}/dock`, { doorId }),
    dockStatus: (siteId: string, id: string, status: "completed" | "cancelled" | "no_show") => call("POST", `${site(siteId)}/dock-appointments/${id}/status`, { status }),
    dockYard: (siteId: string, date?: string) => call<DockYard>("GET", `${site(siteId)}/dock-yard${date ? `?date=${date}` : ""}`),
    dockMetrics: (siteId: string, days = 30) => call<DockMetrics>("GET", `${site(siteId)}/dock-metrics?days=${days}`),
    dockLinks: (siteId: string) => call<{ links: DockLink[] }>("GET", `${site(siteId)}/dock-links`),
    createDockLink: (siteId: string, b: { label: string; carrier?: string; direction?: "inbound" | "outbound" | "both"; maxOpen?: number }) => call<{ id: string; token: string }>("POST", `${site(siteId)}/dock-links`, b),
    setDockLink: (siteId: string, id: string, active: boolean) => call("POST", `${site(siteId)}/dock-links/${id}/active`, { active }),
    trackingLink: (siteId: string, id: string) => call<TrackingLink>("GET", `${site(siteId)}/shipments/${id}/tracking-link`),
    setTrackingLink: (siteId: string, id: string, b: { rotate?: boolean; enabled?: boolean }) => call<TrackingLink>("POST", `${site(siteId)}/shipments/${id}/tracking-link`, b),
    sendTrackingLink: (siteId: string, id: string, email: string, locale?: string) => call<{ sent: boolean; reason?: string }>("POST", `${site(siteId)}/shipments/${id}/tracking-link/send`, { email, locale }),
    publicTrack: (token: string) => call<PublicTracking>("GET", `/public/track/${token}`),
    publicTrackSubscribe: (token: string, email: string) => call<{ subscribed: boolean }>("POST", `/public/track/${token}/subscribe`, { email }),
    publicTrackUnsubscribe: (token: string, sub: string) => call<{ unsubscribed: boolean }>("POST", `/public/track/${token}/unsubscribe`, { sub }),
    publicDock: (token: string) => call<PublicDockInfo>("GET", `/public/dock/${token}`),
    publicDockSlots: (token: string, date: string, slots = 1, direction?: "inbound" | "outbound") => call<{ slots: { start: string; end: string; free: boolean }[]; timezone: string }>("GET", `/public/dock/${token}/slots?date=${date}&slots=${slots}${direction ? `&direction=${direction}` : ""}`),
    publicDockBook: (token: string, b: PublicBooking) => call<{ number: string; cancelCode: string; start: string; end: string; timezone: string; emailSent: boolean | null }>("POST", `/public/dock/${token}/book`, b),
    publicDockCancel: (token: string, number: string, cancelCode: string) => call<{ status: string }>("POST", `/public/dock/${token}/cancel`, { number, cancelCode }),
    slottingOpen: (siteId: string) => call<{ groups: SlotOpenGroup[] }>("GET", `${site(siteId)}/slotting/open`),
    applySlotting: (siteId: string, b: SlotQuery & { ids: string[] }) => call<{ created: number; numbers: string[]; savedM: number }>("POST", `${site(siteId)}/slotting/apply`, b),
    pickTasks: (siteId: string) => call<{ tasks: Record<string, unknown>[] }>("GET", `${site(siteId)}/pick-tasks`),
    designs: (kind?: string) => call<{ designs: { id: string; kind: string; name: string; design: unknown; isDefault: boolean; legacy?: boolean }[] }>("GET", `/designs${kind ? `?kind=${kind}` : ""}`),
    createDesign: (b: { kind: string; name: string; design: unknown; isDefault?: boolean }) => call<{ id: string }>("POST", "/designs", b),
    saveDesign: (id: string, b: { name?: string; design?: unknown }) => call<{ ok: boolean }>("PUT", `/designs/${id}`, b),
    deleteDesign: (id: string) => call<{ ok: boolean }>("DELETE", `/designs/${id}`),
    defaultDesign: (id: string) => call<{ ok: boolean }>("POST", `/designs/${id}/default`),
    duplicateDesign: (id: string) => call<{ id: string }>("POST", `/designs/${id}/duplicate`),
    orderPrintData: (orderId: string) => call<{ fields: Record<string, string>; rows: Record<string, string | number>[] }>("GET", `/orders/${orderId}/print-data`),
    labelTemplates: () => call<{ templates: Record<string, unknown> }>("GET", "/label-templates"),
    saveLabelTemplate: (kind: string, t: unknown) => call<{ ok: boolean }>("PUT", `/label-templates/${kind}`, t),
    deleteLabelTemplate: (kind: string) => call<{ ok: boolean }>("DELETE", `/label-templates/${kind}`),
    ledgerCsv: async (siteId: string, from: string, to: string): Promise<string> => {
      const r = await send("GET", `${site(siteId)}/reports/ledger.csv?from=${from}&to=${to}`, undefined, getLocale());
      if (!r.ok) { const d = (await r.json().catch(() => ({}))) as { error?: string; message?: string }; throw new ApiError(r.status, d.error ?? "error", d.message ?? r.statusText); }
      return r.text();
    },
    clients: () => call<{ clients: ClientRow[] }>("GET", "/clients"),
    client: (customer: string) => call<{ customer: string; terms: ClientTerms | null; skus: string[] }>("GET", `/clients/${encodeURIComponent(customer)}`),
    saveClientTerms: (customer: string, b: ClientTerms) => call<{ ok: boolean }>("PUT", `/clients/${encodeURIComponent(customer)}/terms`, b),
    removeClientTerms: (customer: string) => call<{ ok: boolean }>("DELETE", `/clients/${encodeURIComponent(customer)}/terms`),
    setClientProducts: (customer: string, skus: string[]) => call<{ assigned: number; released: number; total: number }>("PUT", `/clients/${encodeURIComponent(customer)}/products`, { skus }),
    portalMe: () => call<{ customer: string; name: string }>("GET", "/portal/me"),
    portalStock: () => call<{ stock: PortalStock[] }>("GET", "/portal/stock"),
    portalOrders: (before?: string) => call<{ orders: PortalOrder[]; nextBefore: string | null }>("GET", `/portal/orders?limit=25${before ? `&before=${encodeURIComponent(before)}` : ""}`),
    portalPlaceOrder: (b: { reference?: string; lines: { productId: string; quantity: number }[] }) => call<{ id: string; number: string }>("POST", "/portal/orders", b),
    portalInvoices: () => call<{ invoices: PortalInvoice[] }>("GET", "/portal/invoices"),
    stockAsOf: (siteId: string, at: string, cursor?: string, q?: string) => call<{ rows: AsOfRow[]; nextCursor: string | null; snapshotDay: string | null }>("GET", `${site(siteId)}/reports/stock-as-of?at=${encodeURIComponent(at)}&limit=100${cursor ? `&cursor=${cursor}` : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`),
    valuation: (siteId: string, at?: string) => call<{ at: string; units: number; value: number; skus: number; positions: number; snapshotDay: string | null; note: string }>("GET", `${site(siteId)}/reports/valuation${at ? `?at=${encodeURIComponent(at)}` : ""}`),
    movementsReport: (siteId: string, from: string, to: string, groupBy: "day" | "reason" | "product") => call<{ rows: MovementRow[] }>("GET", `${site(siteId)}/reports/movements?from=${from}&to=${to}&groupBy=${groupBy}`),
    reconcile: () => call<{ ok: boolean; mismatchCount: number; mismatches: { id: string; total: number; ledger: number }[]; snapshots: { latestDay: string | null; days: number } }>("GET", "/reports/reconcile"),
    takeSnapshots: () => call<{ days: number }>("POST", "/reports/snapshots", {}),
    workflows: () => call<{ workflows: WorkflowRow[]; events: WorkflowMeta }>("GET", "/workflows"),
    saveWorkflow: (w: Omit<WorkflowRow, "id">, id?: string) => (id ? call<{ ok: boolean }>("PUT", `/workflows/${id}`, w) : call<{ id: string }>("POST", "/workflows", w)),
    deleteWorkflow: (id: string) => call<{ ok: boolean }>("DELETE", `/workflows/${id}`),
    testWorkflow: (b: { event: string; facts: Record<string, string | number>; role: string }) => call<{ matched: string[]; refused: string | null; flags: { workflow: string; label: string }[] }>("POST", "/workflows/test", b),
    titechErpConnections: () => call<{ connections: { id: string; siteId: string; erpName: string; active: boolean; callbackUrl: string | null }[] }>("GET", "/integrations/titecherp/connections"),
    connectTitechErp: (body: { siteId: string; erpName: string; callbackUrl?: string }) =>
      call<{ id: string; token: string; webhookSecret: string | null }>("POST", "/integrations/titecherp/connections", body),
    approveTitechErpPairing: (body: { siteId: string; erpName: string; returnUrl: string; callbackUrl: string; state: string }) =>
      call<{ redirectUrl: string }>("POST", "/integrations/titecherp/pairings", body),
    disconnectTitechErp: (id: string) => call<{ ok: boolean }>("DELETE", `/integrations/titecherp/connections/${id}`),
    automationEndpoints: () => call<{ endpoints: AutomationEndpoint[]; events: string[] }>("GET", "/automation/endpoints"),
    createAutomationEndpoint: (b: { name: string; kind: AutomationEndpoint["kind"]; url: string; events: string[] }) => call<{ id: string; secret: string; inboundKey: string }>("POST", "/automation/endpoints", b),
    updateAutomationEndpoint: (id: string, b: { active?: boolean; events?: string[]; url?: string; name?: string }) => call<{ ok: boolean }>("PATCH", `/automation/endpoints/${id}`, b),
    deleteAutomationEndpoint: (id: string) => call<{ ok: boolean }>("DELETE", `/automation/endpoints/${id}`),
    testAutomationEndpoint: (id: string) => call<{ status: string; attempts: number; error: string | null }>("POST", `/automation/endpoints/${id}/test`),
    apiKeys: () => call<{ keys: ApiKeyRow[]; scopes: string[] }>("GET", "/api-keys"),
    createApiKey: (b: { name: string; scopes: string[]; siteId: string | null; expiresAt: string | null }) => call<{ id: string; key: string; prefix: string }>("POST", "/api-keys", b),
    revokeApiKey: (id: string) => call<{ ok: boolean }>("POST", `/api-keys/${id}/revoke`),
    ediPartners: () => call<{ partners: EdiPartner[] }>("GET", "/edi/partners"),
    saveEdiPartner: (b: EdiPartnerInput, id?: string) => (id ? call<{ ok: boolean }>("PUT", `/edi/partners/${id}`, b) : call<{ id: string }>("POST", "/edi/partners", b)),
    deleteEdiPartner: (id: string) => call<{ ok: boolean }>("DELETE", `/edi/partners/${id}`),
    ediMessages: () => call<{ messages: EdiMessageRow[] }>("GET", "/edi/messages"),
    ediMessage: (id: string) => call<{ id: string; raw: string; error: string | null }>("GET", `/edi/messages/${id}`),
    testEdiPartner: (id: string) => call<{ ok: boolean; checks: { name: string; ok: boolean; detail: string }[] }>("POST", `/edi/partners/${id}/test`),
    syncEdiPartner: (id: string) => call<{ received: number; rejected: number; sent: number }>("POST", `/edi/partners/${id}/sync`),
    generateEdiCertificate: (id: string) => call<{ certificate: string; subject: string; notAfter: string; fingerprint: string }>("POST", `/edi/partners/${id}/generate-certificate`),
    retryEdiMessage: (id: string) => call<{ ok: boolean }>("POST", `/edi/messages/${id}/retry`),
    ediXrefs: () => call<{ xrefs: EdiXref[] }>("GET", "/edi/xrefs"),
    addEdiXref: (b: { partnerId: string | null; kind: "gtin" | "buyer_sku"; code: string; sku: string; unitsPer: number }) => call<{ id: string }>("POST", "/edi/xrefs", b),
    deleteEdiXref: (id: string) => call<{ ok: boolean }>("DELETE", `/edi/xrefs/${id}`),
    uploadEdi: (text: string) => call<{ duplicate: boolean; orders: string[]; partner: string }>("POST", "/edi/messages", { text }),
    replayDelivery: (id: string) => call<{ id: string }>("POST", `/automation/deliveries/${id}/replay`),
    rotateEndpointSecret: (id: string) => call<{ secret: string }>("POST", `/automation/endpoints/${id}/rotate-secret`),
    automationDeliveries: () => call<{ deliveries: AutomationDelivery[] }>("GET", "/automation/deliveries"),
    claimPickTask: (siteId: string, id: string, b: { key: string; name: string }) => call("POST", `${site(siteId)}/pick-tasks/${id}/claim`, b),
    assignPickTask: (siteId: string, id: string, b: { key: string; name: string }) => call("POST", `${site(siteId)}/pick-tasks/${id}/assign`, b),
    pickTaskStatus: (siteId: string, id: string, status: "in_progress" | "paused") => call("POST", `${site(siteId)}/pick-tasks/${id}/status`, { status }),
    confirmPickLine: (siteId: string, id: string, lineId: string, quantity: number, shortReason?: string) => call<{ completed: boolean }>("POST", `${site(siteId)}/pick-tasks/${id}/confirm`, { lineId, quantity, ...(shortReason ? { shortReason } : {}) }),
    setOrderPriority: (siteId: string, id: string, priority: string) => call("POST", `${site(siteId)}/orders/${id}/priority`, { priority }),
    modifyOrderLines: (siteId: string, id: string, lines: { lineId: string; quantity: number }[]) => call("POST", `${site(siteId)}/orders/${id}/lines`, { lines }),
    sync: (accountKey: string) => call<{ responses: Record<string, unknown> }>("GET", "/sync", undefined, accountKey),
    serials: (siteId: string) => call<{ serials: Record<string, unknown>[] }>("GET", `${site(siteId)}/serials`),
    registerSerials: (siteId: string, b: { productId: string; locationId: string; lot: string; text: string }) => call<{ registered: number }>("POST", `${site(siteId)}/serials`, b),
    serialStatus: (siteId: string, serial: string, status: string, ref?: string) => call("POST", `${site(siteId)}/serials/${encodeURIComponent(serial)}/status`, { status, ref }),
    kits: () => call<{ kits: Record<string, unknown>[] }>("GET", "/kits"),
    kitBuilds: (siteId: string) => call<{ builds: Record<string, unknown>[] }>("GET", `${site(siteId)}/kit-builds`),
    buildKit: (siteId: string, kitId: string, b: { number: string; quantity: number }, idempotencyKey = newKey()) => call("POST", `${site(siteId)}/kits/${kitId}/build`, { idempotencyKey, ...b }),
    adjustments: (siteId: string) => call<{ adjustments: Record<string, unknown>[] }>("GET", `${site(siteId)}/adjustments`),
    netSites: () => call<{ sites: NetSite[] }>("GET", "/network/sites"),
    netStock: (q = "") => call<{ sites: { id: string; code: string; name: string }[]; products: NetProduct[] }>("GET", `/network/stock${q ? `?q=${encodeURIComponent(q)}` : ""}`),
    netSuggestions: () => call<{ suggestions: NetSuggestion[] }>("GET", "/network/suggestions"),
    netCompanies: () => call<{ companies: CompanySummary[] }>("GET", "/network/companies"),
    siteTransfers: () => call<{ transfers: SiteTransfer[] }>("GET", "/site-transfers"),
    siteTransferDestinations: () => call<{ sites: { id: string; code: string; name: string }[] }>("GET", "/site-transfers/destinations"),
    createSiteTransfer: (b: { fromSiteId: string; toSiteId: string; reason?: string; carrier?: string; lines: { productId: string; quantity: number }[] }, idempotencyKey = newKey()) => call<{ id: string; number: string }>("POST", "/site-transfers", { idempotencyKey, ...b }),
    shipSiteTransfer: (id: string, b: { carrier?: string; tracking?: string } = {}, idempotencyKey = newKey()) => call<{ status: string }>("POST", `/site-transfers/${id}/ship`, { idempotencyKey, ...b }),
    receiveSiteTransfer: (id: string, lines: { lineId: string; locationId?: string; received: number; damaged: number }[], idempotencyKey = newKey()) => call<{ status: string; received: number; damaged: number; missing: number }>("POST", `/site-transfers/${id}/receive`, { idempotencyKey, lines }),
    cancelSiteTransfer: (id: string, idempotencyKey = newKey()) => call<{ status: string; returned: number }>("POST", `/site-transfers/${id}/cancel`, { idempotencyKey }),
    companies: () => call<{ companies: CompanyAccount[] }>("GET", "/auth/companies"),
    linkCompany: (b: { tenant: string; email: string; password: string; code?: string }) => call<{ companies: CompanyAccount[] }>("POST", "/auth/companies/link", b),
    unlinkCompany: (userId: string) => call<{ ok: boolean }>("POST", `/auth/companies/${userId}/unlink`, {}),
    switchCompany: (userId: string) => call<{ ok: boolean }>("POST", "/auth/companies/switch", { userId }),
    decideAdjustment: (siteId: string, id: string, approve: boolean) => call("POST", `${site(siteId)}/adjustments/${id}/${approve ? "approve" : "reject"}`),
  };
}
export type Api = ReturnType<typeof createApi>;
