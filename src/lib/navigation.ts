import {
  LayoutDashboard,
  LineChart,
  Boxes,
  PackageSearch,
  Warehouse,
  PackageOpen,
  Truck,
  ScanLine,
  ArrowLeftRight,
  SlidersHorizontal,
  ClipboardList,
  Factory,
  Building2,
  Users,
  FileBarChart,
  History,
  Settings,
  ClipboardCheck,
  Layers,
  CalendarRange,
  Gauge,
  SlidersVertical,
  Undo2,
  PackageCheck,
  CalendarClock,
  ShieldCheck,
  Package2,
  Receipt,
  Upload,
  BookOpenText,
  FolderOpen,
  SearchCheck,
  Barcode,
  FlaskConical,
  BellRing,
  UserCog,
  type LucideIcon,
} from "lucide-react";
import { moduleOfPath, type ModuleKey } from "@/lib/domain/modules";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  description: string;
  badgeKey?: "pendingOrders" | "inboundToday" | "activePicks" | "pendingAdjustments" | "lowStock";
}

export interface NavSection {
  title: string;
  items: NavItem[];
}

export const NAVIGATION: NavSection[] = [
  {
    title: "Overview",
    items: [
      { title: "Dashboard", href: "/dashboard", icon: LayoutDashboard, description: "Live operational state of the site" },
      { title: "Analytics", href: "/analytics", icon: LineChart, description: "KPIs, trends and performance" },
    ],
  },
  {
    title: "Warehouse Operations",
    items: [
      { title: "Inventory", href: "/inventory", icon: Boxes, description: "Stock on hand by SKU and location", badgeKey: "lowStock" },
      { title: "Products / SKU Catalog", href: "/products", icon: PackageSearch, description: "Master data for every item" },
      { title: "Locations & Storage", href: "/locations", icon: Warehouse, description: "Zones, racks, bins and occupancy" },
      { title: "Inbound Operations", href: "/inbound", icon: PackageOpen, description: "ASNs, receiving and putaway", badgeKey: "inboundToday" },
      { title: "Outbound Operations", href: "/outbound", icon: Truck, description: "Fulfilment pipeline and shipping" },
      { title: "Picking & Packing", href: "/picking", icon: ScanLine, description: "Operator task execution", badgeKey: "activePicks" },
      { title: "Shipping", href: "/shipping", icon: PackageCheck, description: "Cartonization, rate shopping, labels and manifests" },
      { title: "Dock & Cross-dock", href: "/dock", icon: CalendarClock, description: "Door appointments and direct-to-order matching" },
      { title: "Quality", href: "/quality", icon: ShieldCheck, description: "Sampling inspections and damage exceptions" },
      { title: "Kitting", href: "/kitting", icon: Package2, description: "Assemble bundles from components" },
      { title: "Planning", href: "/planning", icon: CalendarRange, description: "Waves, replenishment, slotting, backorders" },
      { title: "Stock Transfers", href: "/transfers", icon: ArrowLeftRight, description: "Moves, replenishment and rebalancing" },
      { title: "Pallets & Stock Status", href: "/lpns", icon: Layers, description: "License plates, holds and expiry" },
      { title: "Lot Traceability", href: "/traceability", icon: SearchCheck, description: "Trace and recall a lot from receipt to customer" },
      { title: "Serial Numbers", href: "/serials", icon: Barcode, description: "Track individual units through their life" },
      { title: "Cycle Counts", href: "/cycle-counts", icon: ClipboardCheck, description: "Blind counts, variance review and accuracy" },
      { title: "Returns", href: "/returns", icon: Undo2, description: "RMAs, inspection and restock" },
      { title: "Stock Ledger", href: "/ledger", icon: BookOpenText, description: "Every stock movement with its cause, plus unit converter" },
      { title: "Stock Adjustments", href: "/adjustments", icon: SlidersHorizontal, description: "Counts, write-offs and corrections", badgeKey: "pendingAdjustments" },
    ],
  },
  {
    title: "Management",
    items: [
      { title: "Orders", href: "/orders", icon: ClipboardList, description: "Centralised sales order management", badgeKey: "pendingOrders" },
      { title: "Suppliers", href: "/suppliers", icon: Factory, description: "Vendors and inbound performance" },
      { title: "Customers", href: "/customers", icon: Building2, description: "Accounts, SLAs and ship-to data" },
      { title: "What-if Simulation", href: "/simulation", icon: FlaskConical, description: "Test rule changes on open orders before applying" },
      { title: "Labor Management", href: "/labor", icon: Gauge, description: "Productivity and task assignment" },
      { title: "Employees & Operators", href: "/employees", icon: Users, description: "Workforce, shifts and productivity" },
    ],
  },
  {
    title: "System",
    items: [
      { title: "Insights & Alerts", href: "/insights", icon: BellRing, description: "Exceptions, shelf-life value and cycle times" },
      { title: "Billing", href: "/billing", icon: Receipt, description: "Rate card and customer invoices" },
      { title: "Documents", href: "/documents", icon: FolderOpen, description: "POD, certificates and photos linked to orders" },
      { title: "Bulk Import", href: "/import", icon: Upload, description: "CSV import with validated preview" },
      { title: "Reports", href: "/reports", icon: FileBarChart, description: "Scheduled and on-demand reports" },
      { title: "Activity Logs", href: "/activity", icon: History, description: "Audit trail of every transaction" },
      { title: "Warehouse Rules", href: "/rules", icon: SlidersVertical, description: "Allocation, replenishment, wave and alert rules" },
      { title: "Users & Access", href: "/users", icon: UserCog, description: "Invite people, set their role, sites and screens" },
      { title: "Settings", href: "/settings", icon: Settings, description: "Site, users and integrations" },
    ],
  },
];

export const ALL_NAV_ITEMS = NAVIGATION.flatMap((s) => s.items);

/** The menu for one person: only the screens they may open, and no empty sections. User management needs the server. */
export function visibleNavigation(canSee: (module: ModuleKey) => boolean, apiMode: boolean): NavSection[] {
  const ok = (i: NavItem) => { const m = moduleOfPath(i.href); return !!m && canSee(m) && (apiMode || m !== "users"); };
  return NAVIGATION.map((s) => ({ ...s, items: s.items.filter(ok) })).filter((s) => s.items.length > 0);
}
