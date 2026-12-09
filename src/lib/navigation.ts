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
  Network,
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
  PenTool,
  type LucideIcon,
} from "lucide-react";
import { moduleOfPath, type ModuleKey } from "@/lib/domain/modules";

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  description: string;
  /** Other words people use for this screen, so search finds it ("lots" finds Lot Traceability). */
  keywords?: string;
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
      { title: "Inventory", href: "/inventory", icon: Boxes, description: "Stock on hand by SKU and location", badgeKey: "lowStock", keywords: "stock stocks on hand lots lot quantity" },
      { title: "Products / SKU Catalog", href: "/products", icon: PackageSearch, description: "Master data for every item" },
      { title: "Locations & Storage", href: "/locations", icon: Warehouse, description: "Zones, racks, bins and occupancy", keywords: "map floor plan warehouse layout racks zones bins" },
      { title: "Inbound Operations", href: "/inbound", icon: PackageOpen, description: "ASNs, receiving and putaway", badgeKey: "inboundToday", keywords: "receiving receive asn putaway deliveries purchase orders" },
      { title: "Outbound Operations", href: "/outbound", icon: Truck, description: "Fulfilment pipeline and shipping", keywords: "shipping dispatch fulfilment fulfillment" },
      { title: "Picking & Packing", href: "/picking", icon: ScanLine, description: "Operator task execution", badgeKey: "activePicks", keywords: "pick packing pack tasks wave" },
      { title: "Shipping", href: "/shipping", icon: PackageCheck, description: "Cartonization, rate shopping, labels and manifests" },
      { title: "Dock & Cross-dock", href: "/dock", icon: CalendarClock, description: "Door appointments and direct-to-order matching" },
      { title: "Quality", href: "/quality", icon: ShieldCheck, description: "Sampling inspections and damage exceptions" },
      { title: "Kitting", href: "/kitting", icon: Package2, description: "Assemble bundles from components" },
      { title: "Planning", href: "/planning", icon: CalendarRange, description: "Waves, replenishment, slotting, backorders" },
      { title: "Stock Transfers", href: "/transfers", icon: ArrowLeftRight, description: "Moves, replenishment and rebalancing" },
      { title: "Network", href: "/network", icon: Network, description: "All sites side by side, transfers between sites, other companies", keywords: "multi site warehouses companies inter-site transfer between warehouses" },
      { title: "Pallets & Stock Status", href: "/lpns", icon: Layers, description: "License plates, holds and expiry", keywords: "pallet pallets lpn license plate holds quarantine expiry" },
      { title: "Lot Traceability", href: "/traceability", icon: SearchCheck, description: "Trace and recall a lot from receipt to customer", keywords: "lots lot batch batches recall expiry expiration serial genealogy" },
      { title: "Serial Numbers", href: "/serials", icon: Barcode, description: "Track individual units through their life", keywords: "serial serials imei unit units" },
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
      { title: "Employees & Operators", href: "/employees", icon: Users, description: "Workforce, shifts and productivity", keywords: "staff workers operators people team" },
    ],
  },
  {
    title: "System",
    items: [
      { title: "Insights & Alerts", href: "/insights", icon: BellRing, description: "Exceptions, shelf-life value and cycle times" },
      { title: "Billing", href: "/billing", icon: Receipt, description: "Rate card and customer invoices", keywords: "invoices invoice rates money" },
      { title: "Documents", href: "/documents", icon: FolderOpen, description: "POD, certificates and photos linked to orders" },
      { title: "Label & Document Designer", href: "/designer", icon: PenTool, description: "Design pallet labels, packing slips and barcode formats", keywords: "label labels designer template zpl packing slip delivery note ddt barcode print layout sscc" },
      { title: "Bulk Import", href: "/import", icon: Upload, description: "CSV import with validated preview" },
      { title: "Reports", href: "/reports", icon: FileBarChart, description: "Scheduled and on-demand reports" },
      { title: "Activity Logs", href: "/activity", icon: History, description: "Audit trail of every transaction", keywords: "audit log history logs" },
      { title: "Warehouse Rules", href: "/rules", icon: SlidersVertical, description: "Allocation, replenishment, wave and alert rules" },
      { title: "Users & Access", href: "/users", icon: UserCog, description: "Invite people, set their role, sites and screens", keywords: "users user people person staff team accounts account access roles permissions invite employees workers" },
      { title: "Settings", href: "/settings", icon: Settings, description: "Site, users and integrations", keywords: "profile account notifications company preferences" },
    ],
  },
];

export const ALL_NAV_ITEMS = NAVIGATION.flatMap((s) => s.items);

/** The menu for one person: only the screens they may open, and no empty sections. User management needs the server. */
export function visibleNavigation(canSee: (module: ModuleKey) => boolean, apiMode: boolean): NavSection[] {
  const ok = (i: NavItem) => { const m = moduleOfPath(i.href); return !!m && canSee(m) && (apiMode || m !== "users"); };
  return NAVIGATION.map((s) => ({ ...s, items: s.items.filter(ok) })).filter((s) => s.items.length > 0);
}

const stem = (w: string) => w.replace(/(ies)$/, "y").replace(/(es|s)$/, "");

/** Whether a screen matches what was typed: every word must appear (plurals count) in its title, description or keywords. */
export function matchesNav(item: NavItem, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = `${item.title} ${item.description} ${item.keywords ?? ""}`.toLowerCase();
  const hayWords = hay.split(/[^a-z0-9]+/).map(stem);
  return words.every((w) => hay.includes(w) || hayWords.some((h) => h.startsWith(stem(w)) && stem(w).length >= 2));
}
