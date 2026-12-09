import { t as tr } from "@/lib/i18n";
import { createApi, type Api } from "@/lib/api-client";
import { API_MODE } from "@/lib/api-mode";

/** One API client for the whole app, plus the bits of server state the store needs to address it. */
export const api: Api = createApi();
export const apiSession = {
  /** site code (e.g. "WH-ATL") → server site id, filled in by ApiSync after sign-in. */
  siteIds: new Map<string, string>(),
  /** order / ASN number → server id, so screens keep showing numbers. */
  orderIds: new Map<string, string>(),
  inboundIds: new Map<string, string>(),
  /** inbound line key `${asn}|${sku}` → server line id. */
  inboundLineIds: new Map<string, string>(),
  /** units the server has already booked in per ASN line, so a repeated confirmation only sends the difference. */
  inboundReceived: new Map<string, number>(),
  transferIds: new Map<string, string>(),
  adjustmentIds: new Map<string, string>(),
  returnIds: new Map<string, string>(),
  countIds: new Map<string, string>(),
  shipmentIds: new Map<string, string>(),
  appointmentIds: new Map<string, string>(),
  inspectionIds: new Map<string, string>(),
  invoiceIds: new Map<string, string>(),
  documentIds: new Map<string, string>(),
  lpnIds: new Map<string, string>(),
  taskIds: new Map<string, string>(),
  /** `${order number}|${line index}` to the server order line id. */
  orderLineIds: new Map<string, string>(),
  /** `${task number}|${line index}` to the reservation id the server knows the line by. */
  taskLines: new Map<string, string>(),
  /** Where received stock goes per site: a location the product already sits in, else the first staging/dock/any location. */
  locationIds: new Map<string, { id: string; code: string; type: string }[]>(),
  /** Reload server state into the store; registered by ApiSync. */
  refresh: async (): Promise<void> => {},
  /** Show the last copy again with the changes waiting to be sent laid over it (after one was saved on the device). Registered by ApiSync. */
  reapply: (): void => {},
  /** True once the first server data has been handed to the store. Screens that act on scans wait for it. */
  hydrated: false,
  /** When the data on screen was saved, if it came from this device's copy and the server has not answered yet. */
  snapshotAt: null as string | null,
};
export { API_MODE };

/** Actions already wired to the server. In API mode every other mutating action is refused rather than silently changing local-only data. */
export const CONNECTED_ACTIONS = new Set<string>(["setInventoryHold", "advanceOrder", "setOrderStatus", "createOrder", "createInbound", "advanceInbound", "updateInboundLine", "createTransfer", "moveStock", "setTransferStatus", "createAdjustment", "reviewAdjustment", "createReturn", "reviewReturn", "receiveReturn", "createCycleCount", "startCycleCount", "recordCount", "submitCycleCount", "approveCycleCount", "requestRecount", "cancelCycleCount", "createShipment", "voidShipment", "scheduleAppointment", "setAppointmentStatus", "createInspection", "recordInspection", "registerSerials", "setSerialStatus", "buildKit", "generateInvoice", "setInvoiceStatus", "setRateCard", "addDocument", "deleteDocument", "upsertProduct", "importProducts", "setLocationStatus", "recallLot", "quarantineExpired", "setRules", "upsertSupplier", "upsertCustomer", "upsertEmployee", "setEmployeeStatus", "moveLpn", "splitLpn", "mergeLpns", "generateLpns", "assignTask", "claimTask", "setTaskStatus", "confirmPick", "setOrderPriority", "modifyOrderLines"]);

/** Run a server call from a store action: refresh on success, toast the server's reason on failure. */
export async function runServer(label: string, call: () => Promise<unknown>): Promise<boolean> {
  const { toast } = await import("sonner");
  try {
    const r = await call();
    if ((r as { queued?: boolean } | undefined)?.queued) { apiSession.reapply(); toast.warning(tr("Saved on this device"), { description: tr("There is no connection. It will be sent when the network is back.") }); return true; }
    await apiSession.refresh();
    toast.success(label);
    return true;
  } catch (e) {
    toast.error(tr("The server refused the change"), { description: (e as Error).message });
    return false;
  }
}
