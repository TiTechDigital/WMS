import type { WarehouseId } from "@/lib/constants";

export type { WarehouseId };

export type ID = string;
export type ISODate = string;

/* ───────────────────────────── Catalog ───────────────────────────── */

export const CATEGORIES = [
  "Electronics",
  "Power Tools",
  "Industrial Supplies",
  "Packaging",
  "Home & Kitchen",
  "Health & Beauty",
  "Food & Beverage",
  "Automotive",
  "Office Supplies",
] as const;
export type Category = (typeof CATEGORIES)[number];

export type UnitOfMeasure = "EA" | "BOX" | "CS" | "PK" | "RL" | "KG" | "L" | "PLT";
export type ProductStatus = "active" | "draft" | "discontinued";
export type StorageCondition = "ambient" | "chilled" | "hazmat" | "high-value";

export interface Dimensions {
  length: number; // cm
  width: number;
  height: number;
}

export interface Product {
  id: ID;
  sku: string;
  name: string;
  barcode: string;
  category: Category;
  brand: string;
  description: string;
  uom: UnitOfMeasure;
  unitsPerCase: number;
  weightKg: number;
  dimensions: Dimensions;
  minStock: number;
  maxStock: number;
  reorderQty: number;
  supplierId: ID;
  unitCost: number;
  unitPrice: number;
  storage: StorageCondition;
  status: ProductStatus;
  imageUrl?: string;
  createdAt: ISODate;
  updatedAt: ISODate;
}

/* ───────────────────────────── Locations ───────────────────────────── */

export type LocationType = "pick-bin" | "pallet" | "bulk" | "cold" | "staging" | "dock";
export type LocationStatus = "active" | "blocked" | "maintenance" | "reserved";

export interface Zone {
  id: ID;
  warehouseId: WarehouseId;
  code: string; // "A"
  name: string;
  type: LocationType;
  temperature?: string;
}

export interface Location {
  id: ID;
  code: string; // ATL-A-01-03-B-02
  warehouseId: WarehouseId;
  zone: string;
  aisle: string;
  rack: string;
  shelf: string;
  bin: string;
  type: LocationType;
  capacity: number; // units
  occupied: number; // units
  status: LocationStatus;
  productIds: ID[];
  lastCountedAt: ISODate;
}

/* ───────────────────────────── Inventory ───────────────────────────── */

export type StockStatus = "in_stock" | "low_stock" | "out_of_stock" | "overstock";

export type HoldStatus = "available" | "quarantine" | "qc_hold" | "damaged" | "expired";

export interface InventoryRecord {
  id: ID;
  warehouseId: WarehouseId;
  productId: ID;
  sku: string;
  productName: string;
  category: Category;
  locationId: ID;
  locationCode: string;
  lot: string;
  expiresAt?: ISODate;
  /** Anything other than "available" (or unset) keeps the stock out of allocation. */
  hold?: HoldStatus;
  available: number;
  reserved: number;
  total: number;
  status: StockStatus;
  updatedAt: ISODate;
}

/* ───────────────────────────── Partners ───────────────────────────── */

export interface Supplier {
  id: ID;
  code: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  city: string;
  country: string;
  leadTimeDays: number;
  onTimeRate: number; // %
  qualityScore: number; // %
  openPOs: number;
  spendYtd: number;
  categories: Category[];
  paymentTerms: string;
  status: "active" | "on_hold" | "inactive";
}

export type CustomerType = "Retail" | "Wholesale" | "E-commerce" | "Distributor";
export type SlaTier = "Platinum" | "Gold" | "Standard";

export interface Address {
  line1: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface Customer {
  id: ID;
  code: string;
  name: string;
  type: CustomerType;
  contactName: string;
  email: string;
  phone: string;
  address: Address;
  slaTier: SlaTier;
  ordersYtd: number;
  revenueYtd: number;
  onTimeDelivery: number;
  status: "active" | "credit_hold" | "inactive";
}

/* ───────────────────────────── Inbound ───────────────────────────── */

export const INBOUND_STAGES = ["expected", "arrived", "receiving", "quality_check", "putaway", "completed"] as const;
export type InboundStatus = (typeof INBOUND_STAGES)[number];

export interface InboundLine {
  productId: ID;
  sku: string;
  productName: string;
  expected: number;
  received: number;
  damaged: number;
  /** Supplier lot received (recorded on completion). */
  lot?: string;
}

export interface InboundShipment {
  id: ID; // ASN number
  warehouseId: WarehouseId;
  poNumber: string;
  supplierId: ID;
  supplierName: string;
  carrier: string;
  trackingNumber: string;
  dock?: string;
  expectedAt: ISODate;
  arrivedAt?: ISODate;
  completedAt?: ISODate;
  status: InboundStatus;
  priority: Priority;
  pallets: number;
  lines: InboundLine[];
  notes?: string;
}

/* ───────────────────────────── Outbound / Orders ───────────────────────────── */

export type Priority = "low" | "normal" | "high" | "urgent";

export const ORDER_STAGES = ["new", "allocated", "picking", "packing", "ready_to_ship", "shipped"] as const;
export type OrderStatus = (typeof ORDER_STAGES)[number] | "delivered" | "cancelled" | "on_hold";

export type SalesChannel = "EDI" | "B2B Portal" | "Shopify" | "Marketplace" | "Manual";

export interface OrderLine {
  productId: ID;
  sku: string;
  productName: string;
  locationCode: string;
  quantity: number;
  picked: number;
  packed: number;
  unitPrice: number;
  /** Set when the line was allocated by the engine. */
  lot?: string;
}

export interface Order {
  id: ID; // SO-xxxxx
  warehouseId: WarehouseId;
  customerId: ID;
  customerName: string;
  channel: SalesChannel;
  createdAt: ISODate;
  requestedShipAt: ISODate;
  shippedAt?: ISODate;
  priority: Priority;
  status: OrderStatus;
  shippingAddress: Address;
  carrier: string;
  service: string;
  trackingNumber?: string;
  lines: OrderLine[];
  weightKg: number;
  cartons: number;
  notes?: string;
  /** Stock reserved by the allocation engine. Released on cancel, consumed on ship. */
  reservations?: Reservation[];
  /** Quantity that could not be allocated and is waiting for stock. */
  backorder?: { productId: ID; sku: string; quantity: number }[];
}

/* ───────────────────────────── Tasks ───────────────────────────── */

export type TaskStatus = "queued" | "in_progress" | "paused" | "completed";

export interface PickLine {
  sku: string;
  productName: string;
  locationCode: string;
  quantity: number;
  picked: number;
  uom: UnitOfMeasure;
}

export interface PickTask {
  id: ID;
  warehouseId: WarehouseId;
  orderId: ID;
  customerName: string;
  type: "single" | "batch" | "wave";
  zone: string;
  assigneeId?: ID;
  assigneeName?: string;
  priority: Priority;
  status: TaskStatus;
  createdAt: ISODate;
  startedAt?: ISODate;
  dueAt: ISODate;
  cart?: string;
  lines: PickLine[];
}

export type TransferStatus = "draft" | "requested" | "in_transit" | "completed" | "cancelled";

export interface TransferLine {
  productId: ID;
  sku: string;
  productName: string;
  quantity: number;
}

export interface StockTransfer {
  id: ID;
  warehouseId: WarehouseId;
  type: "internal" | "inter-warehouse" | "replenishment";
  fromLocation: string;
  toLocation: string;
  lines: TransferLine[];
  status: TransferStatus;
  requestedBy: string;
  assignedTo?: string;
  createdAt: ISODate;
  completedAt?: ISODate;
  reason: string;
}

export type AdjustmentReason =
  | "Cycle count"
  | "Damaged goods"
  | "Expired"
  | "Found stock"
  | "Shrinkage"
  | "Data correction"
  | "Return to stock";

export interface StockAdjustment {
  id: ID;
  warehouseId: WarehouseId;
  productId: ID;
  sku: string;
  productName: string;
  locationCode: string;
  before: number;
  after: number;
  reason: AdjustmentReason;
  note?: string;
  requestedBy: string;
  approvedBy?: string;
  createdAt: ISODate;
  status: "pending" | "approved" | "rejected";
  valueImpact: number;
}


/* ───────────────────────────── Allocation ───────────────────────────── */

export interface Reservation {
  inventoryId: ID;
  productId: ID;
  sku: string;
  locationCode: string;
  lot: string;
  expiresAt?: ISODate;
  quantity: number;
}

/* ───────────────────────────── License plates ───────────────────────────── */

export type LpnType = "pallet" | "case" | "tote";

export interface Lpn {
  id: ID; // LPN-00000000
  warehouseId: WarehouseId;
  type: LpnType;
  locationCode: string;
  productId: ID;
  sku: string;
  productName: string;
  lot: string;
  expiresAt?: ISODate;
  quantity: number;
  createdAt: ISODate;
}

/* ───────────────────────────── Rules ───────────────────────────── */

export interface WmsRules {
  allocation: { strategy: "FEFO" | "FIFO"; allowPartial: boolean; minShelfLifeDays: number; preferPickFace: boolean };
  replenishment: { triggerPct: number; targetPct: number; fromTypes: ("pallet" | "bulk")[] };
  wave: { groupBy: "carrier" | "zone" | "priority"; maxOrders: number; cutoffBufferMin: number };
  putaway: { preferConsolidation: boolean; minFreeUnits: number };
  alerts: { expiryDays: number; lowStockPct: number; cutoffRiskMin: number };
}

/* ───────────────────────────── Cycle counts ───────────────────────────── */

export type CycleCountStatus = "scheduled" | "in_progress" | "review" | "completed" | "cancelled";

export interface CycleCountLine {
  inventoryId: ID;
  productId: ID;
  sku: string;
  productName: string;
  locationCode: string;
  /** System quantity at the time the count was created. Hidden from the counter (blind count). */
  expected: number;
  counted?: number;
  unitCost: number;
}

export interface CycleCount {
  id: ID; // CC-xxxx
  warehouseId: WarehouseId;
  name: string;
  /** Zone code the count covers, or "Custom". */
  scope: string;
  status: CycleCountStatus;
  scheduledFor: ISODate;
  createdBy: string;
  assignedTo?: string;
  createdAt: ISODate;
  completedAt?: ISODate;
  lines: CycleCountLine[];
}

/* ───────────────────────────── Returns ───────────────────────────── */

export type ReturnStatus = "requested" | "authorized" | "received" | "closed" | "rejected";
export type ReturnDisposition = "restock" | "quarantine" | "scrap";
export type ReturnReason = "Damaged in transit" | "Wrong item shipped" | "Defective" | "Customer changed mind" | "Not as described";

export interface ReturnLine {
  productId: ID;
  sku: string;
  productName: string;
  quantity: number;
  unitPrice: number;
  receivedQty: number;
  disposition?: ReturnDisposition;
}

export interface ReturnOrder {
  id: ID; // RMA-xxxx
  warehouseId: WarehouseId;
  orderId: ID;
  customerName: string;
  reason: ReturnReason;
  status: ReturnStatus;
  lines: ReturnLine[];
  createdAt: ISODate;
  receivedAt?: ISODate;
  closedAt?: ISODate;
  notes?: string;
}

/* ───────────────────────────── People ───────────────────────────── */

export type EmployeeRole =
  | "Picker"
  | "Packer"
  | "Receiver"
  | "Forklift Operator"
  | "Inventory Controller"
  | "Shift Supervisor"
  | "Warehouse Manager";

export interface Employee {
  id: ID;
  badge: string;
  name: string;
  email: string;
  role: EmployeeRole;
  warehouseId: WarehouseId;
  shift: "Morning" | "Afternoon" | "Night";
  zone: string;
  status: "on_shift" | "on_break" | "off_shift" | "on_leave";
  unitsPerHour: number;
  accuracy: number;
  tasksToday: number;
  certifications: string[];
  device?: string;
  hiredAt: ISODate;
}

/* ───────────────────────────── System ───────────────────────────── */

export type LogModule =
  | "Inventory"
  | "Inbound"
  | "Outbound"
  | "Picking"
  | "Transfers"
  | "Adjustments"
  | "Cycle counts"
  | "Returns"
  | "Products"
  | "Locations"
  | "Users"
  | "System";

export interface ActivityEvent {
  id: ID;
  warehouseId: WarehouseId;
  timestamp: ISODate;
  actor: string;
  actorRole: string;
  module: LogModule;
  action: string;
  entity: string;
  details: string;
  severity: "info" | "success" | "warning" | "critical";
  source: "Web" | "RF Scanner" | "API" | "System";
}

export interface AppNotification {
  id: ID;
  title: string;
  body: string;
  timestamp: ISODate;
  kind: "alert" | "inbound" | "outbound" | "system" | "task";
  read: boolean;
  href: string;
}

export interface DailyMetric {
  date: ISODate; // YYYY-MM-DD
  inbound: number; // units received
  outbound: number; // units shipped
  adjustments: number;
  stockOnHand: number;
  ordersReceived: number;
  ordersShipped: number;
  onTimeRate: number;
  pickRate: number; // units / labor hour
  avgPickMinutes: number;
  accuracy: number;
  utilization: number;
}

/* ───────────────────────────── Shipping ───────────────────────────── */

export interface ShipmentCarton {
  seq: number;
  cartonCode: string;
  weightKg: number;
  tracking: string;
  items: { productId: string; sku: string; productName: string; quantity: number }[];
}

export interface Shipment {
  id: ID; // SHP-xxxxx
  orderId: ID;
  warehouseId: WarehouseId;
  carrier: string;
  service: string;
  cartons: ShipmentCarton[];
  cost: number;
  transitDays: number;
  createdAt: ISODate;
  createdBy: string;
  status: "labelled" | "voided";
}

/* ───────────────────── Dock, quality, kitting ───────────────────── */

export type AppointmentStatus = "scheduled" | "checked_in" | "completed" | "cancelled" | "no_show";
export interface DockAppointment {
  id: ID; // APT-xxxxx
  warehouseId: WarehouseId;
  door: string; // dock location code
  direction: "inbound" | "outbound";
  carrier: string;
  ref?: string; // ASN or order
  start: ISODate;
  end: ISODate;
  status: AppointmentStatus;
}

export type InspectionKind = "qc" | "damage";
export interface Inspection {
  id: ID; // QC-xxxxx
  warehouseId: WarehouseId;
  kind: InspectionKind;
  inventoryId: ID;
  sku: string;
  lot: string;
  locationCode: string;
  lotSize: number;
  sampleSize: number;
  acceptNumber: number;
  defects: number;
  critical: boolean;
  notes?: string;
  status: "pending" | "passed" | "failed";
  disposition?: "release" | "quarantine" | "reject";
  createdAt: ISODate;
  inspector?: string;
}

export interface KitComponent { productId: ID; sku: string; quantity: number }
export interface Kit { id: ID; sku: string; name: string; components: KitComponent[] }
export interface KitBuild { id: ID; warehouseId: WarehouseId; kitId: ID; quantity: number; createdAt: ISODate; by: string }

/* ───────────────────────────── Billing ───────────────────────────── */

export interface RateCard { perPickLine: number; perUnit: number; perCarton: number; freightMarkupPct: number; taxPct: number; minimumCharge: number; storagePerPalletDay?: number; storagePerUnitDay?: number }
export interface InvoiceLine { description: string; quantity: number; rate: number; amount: number }
export interface Invoice {
  id: ID; // INV-xxxxx
  customerId: ID;
  customerName: string;
  from: ISODate;
  to: ISODate;
  lines: InvoiceLine[];
  orderIds: ID[];
  subtotal: number;
  tax: number;
  total: number;
  status: "issued" | "paid" | "void";
  createdAt: ISODate;
}

/* ───────────────────────────── Stock ledger ───────────────────────────── */

export interface LedgerEntry {
  id: ID;
  timestamp: ISODate;
  warehouseId: WarehouseId;
  inventoryId: ID;
  sku: string;
  lot: string;
  locationCode: string;
  delta: number;
  balance: number;
  reason: string; // activity action that caused the change
  ref: string; // entity of that activity (order, ASN, count…)
  actor: string;
}

/* ───────────────────────────── Documents ───────────────────────────── */

export interface StoredDocument {
  id: ID; // DOC-xxxxx
  warehouseId: WarehouseId;
  name: string;
  mime: string;
  size: number;
  kind: "BOL" | "POD" | "Invoice" | "Certificate" | "Photo" | "Other";
  ref: string; // order, ASN, return, count…
  url: string; // object URL, valid for this session only
  uploadedBy: string;
  createdAt: ISODate;
}

/* ───────────────────────────── Serial numbers ───────────────────────────── */

export type SerialStatus = "in_stock" | "shipped" | "returned" | "scrapped";
export interface SerialEvent { at: ISODate; status: SerialStatus; by: string; ref?: string }
export interface SerialUnit {
  serial: string;
  warehouseId: WarehouseId;
  productId: ID;
  sku: string;
  lot?: string;
  locationCode: string;
  status: SerialStatus;
  orderId?: ID;
  history: SerialEvent[];
}
