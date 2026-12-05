// ─────────────────────────────────────────────────────────────────────────────
// ONE FILE TO EDIT: chapters, durations, captions, voiceover lines.
// Every chapter has a fixed length (seconds). Clip segments are sped up/slowed
// automatically so the chapter fits exactly. The whole video must total 600s.
// ─────────────────────────────────────────────────────────────────────────────
import c00 from "./marks/c00_intro.marks.json";
import c01 from "./marks/c01_dashboard.marks.json";
import c02 from "./marks/c02_stock.marks.json";
import c03 from "./marks/c03_map.marks.json";
import c04 from "./marks/c04_inbound.marks.json";
import c05 from "./marks/c05_orders.marks.json";
import c06 from "./marks/c06_pick.marks.json";
import c06b from "./marks/c06b_ship.marks.json";
import c07 from "./marks/c07_accuracy.marks.json";
import c08 from "./marks/c08_exceptions.marks.json";
import c09 from "./marks/c09_optimise.marks.json";
import c10 from "./marks/c10_business.marks.json";
import c11 from "./marks/c11_anywhere.marks.json";
import c11b from "./marks/c11b_mobile.marks.json";

import changes from "./changes.json";

export const FPS = 30;
export const BRAND = { name: "Stokka", tagline: "Warehouse management, made simple", blue: "#2563EB", navy: "#0B1220", ink: "#111827" };
/** Optional closing contact lines. Leave empty to hide. */
export const CONTACT: string[] = [];

export type Zoom = [number, number, number]; // [centerX, centerY, scale] as fractions of the screen
export type Ring = [number, number, number, number]; // [x, y, w, h] fractions of the screen
export interface Cap { mark: string; text: string; say: string; lead?: number; zoom?: Zoom; ring?: Ring; ticks?: string[] }
export type Seg =
  | { kind: "clip"; clip: string; marks: { t: number; label: string }[]; from: number; to: number; dur: number; caps: Cap[]; phone?: boolean }
  | { kind: "card"; dur: number; title: string; sub?: string; items?: string[]; say: string; ticks?: string[]; variant?: "problem" | "ai" | "close" };
export interface Chapter { id: string; title: string; plain: string; dur: number; modules: string[]; segs: Seg[] }

export const CHAPTERS: Chapter[] = [
  {
    id: "start", title: "Welcome to Stokka", plain: "One system for the whole warehouse", dur: 30,
    modules: ["Sign-in & roles", "Multi-site"],
    segs: [
      { kind: "card", variant: "problem", dur: 6, title: "Stock that doesn't match. Orders that ship late.", sub: "Stokka puts every step of your warehouse in one place, so everyone sees the same truth.",
        items: ["Receiving", "Storage", "Picking", "Shipping", "Control"], say: "Running a warehouse means keeping stock, people and orders in step. Stokka puts all of it in one simple system." },
      { kind: "clip", clip: "c00_intro", marks: c00, from: 1.0, to: 26.8, dur: 24, caps: [
        { mark: "login", text: "Sign in with your own account", say: "Everyone signs in with their own account.", lead: 0.3 },
        { mark: "roles", text: "Five roles: from view-only to full admin", say: "Each person gets a role, from view-only to full admin, so they only see and do what they should.", lead: 3.5, ticks: ["Sign-in & roles"] },
        { mark: "dashboard", text: "Your day starts on one live screen", say: "And your day starts on one live screen.", lead: 1.5 },
        { mark: "sites", text: "Switch between warehouses in one click", say: "Running several sites? Switch between them in one click.", lead: 2.2, ticks: ["Multi-site"] },
      ] },
    ],
  },
  {
    id: "control", title: "See everything at once", plain: "Your control room", dur: 50,
    modules: ["Dashboard", "Analytics", "Insights & alerts", "Reports"],
    segs: [
      { kind: "clip", clip: "c01_dashboard", marks: c01, from: 0.5, to: 45.7, dur: 50, caps: [
        { mark: "dashboard", text: "What needs attention, right now", say: "The dashboard shows what needs attention right now: late orders, empty shelves, blocked locations.", lead: 3, zoom: [0.56, 0.2, 1.35], ring: [0.14, 0.135, 0.85, 0.12], ticks: ["Dashboard"] },
        { mark: "charts", text: "Live stock, in and out, capacity by zone", say: "Below, live charts show stock movement, goods in and out, and how full each zone is.", lead: 4, zoom: [0.5, 0.6, 1.0] },
        { mark: "bottom", text: "On-time delivery and fill rate at a glance", say: "On-time delivery and fill rate are always one glance away.", lead: 4 },
        { mark: "analytics", text: "Analytics: compare any period", say: "Analytics lets you compare any period with the one before.", lead: 3, ticks: ["Analytics"] },
        { mark: "insights", text: "Alerts before small problems get big", say: "Insights warns you early about low stock and items nearing expiry.", lead: 3, ticks: ["Insights & alerts"] },
        { mark: "reports", text: "Reports that export real files", say: "And reports produce real files you can send to your team or your customers.", lead: 3, ticks: ["Reports"] },
      ] },
    ],
  },
  {
    id: "stock", title: "Know what you have", plain: "Products, stock and history", dur: 40,
    modules: ["Inventory", "Products", "Stock ledger", "Pallets & stock status", "Adjustments", "Bulk import"],
    segs: [
      { kind: "clip", clip: "c02_stock", marks: c02, from: 3.5, to: 46.6, dur: 40, caps: [
        { mark: "inventory", text: "Every unit, every location", say: "Inventory shows every product, where it is, and whether it is available or reserved.", lead: 3.5, ticks: ["Inventory"] },
        { mark: "drawer", text: "Click any item for its full story", say: "Click any item to see its locations and history.", lead: 2 },
        { mark: "products", text: "Your product catalog", say: "The catalog holds your products, with barcodes and photos.", lead: 2.2, ticks: ["Products"] },
        { mark: "ledger", text: "Every change is recorded and explained", say: "The ledger records every change to stock, and why it happened.", lead: 2.2, ticks: ["Stock ledger"] },
        { mark: "lpns", text: "Pallets: move, split, merge, hold", say: "Pallets can be moved, split, merged, or put on hold.", lead: 2.2, ticks: ["Pallets & stock status"] },
        { mark: "adjustments", text: "Corrections need approval", say: "Stock corrections go through an approval, so nothing changes silently.", lead: 2.2, ticks: ["Adjustments"] },
        { mark: "import", text: "Bring your catalog in from a spreadsheet", say: "And you can bring your whole catalog in from a spreadsheet.", lead: 2, ticks: ["Bulk import"] },
      ] },
    ],
  },
  {
    id: "map", title: "Map your warehouse", plain: "See every shelf", dur: 60,
    modules: ["Locations floor plan", "SKU locate", "Location list"],
    segs: [
      { kind: "clip", clip: "c03_map", marks: c03, from: 6.0, to: 57.6, dur: 60, caps: [
        { mark: "floorplan", text: "Your warehouse, as a live map", say: "This is your warehouse as a live map. Every square is a storage position, shaded by how full it is.", lead: 4, zoom: [0.55, 0.5, 1.15], ticks: ["Locations floor plan"] },
        { mark: "hover", text: "Hover any position for details", say: "Hover over any position to see what is stored there.", lead: 3, zoom: [0.5, 0.55, 1.5] },
        { mark: "cell", text: "Open a position to inspect it", say: "Open it to see the stock inside.", lead: 2.5 },
        { mark: "locate", text: "Find any product in seconds", say: "Type a product code and Stokka shows you exactly where it is on the map.", lead: 6, zoom: [0.8, 0.27, 1.5], ticks: ["SKU locate"] },
        { mark: "zones", text: "Zones: fast pick, reserve, bulk, cold", say: "Zones keep things organised: fast-moving items, reserve pallets, bulk floor and cold storage.", lead: 3 },
        { mark: "cold", text: "Temperature-controlled zones are marked", say: "Cold storage is clearly marked with its temperature range.", lead: 3 },
        { mark: "list", text: "Or browse as a searchable list", say: "Prefer a list? Switch views any time.", lead: 3, ticks: ["Location list"] },
      ] },
    ],
  },
  {
    id: "receive", title: "Receive goods", plain: "From truck to shelf", dur: 55,
    modules: ["Inbound", "Putaway suggestions", "Dock & cross-dock", "Quality", "Documents"],
    segs: [
      { kind: "clip", clip: "c04_inbound", marks: c04, from: 5.5, to: 51.7, dur: 55, caps: [
        { mark: "pipeline", text: "Expected → Arrived → Receiving → QC → Putaway", say: "Every delivery moves through simple steps: expected, arrived, receiving, quality check, and putaway.", lead: 3.5, ticks: ["Inbound"] },
        { mark: "putaway", text: "Stokka suggests where each pallet should go", say: "When goods are ready, Stokka suggests the best place to store them, and tells you why.", lead: 3, zoom: [0.7, 0.3, 1.3], ticks: ["Putaway suggestions"] },
        { mark: "posted", text: "Confirm — stock appears in inventory", say: "One click confirms it, and the stock is instantly in your inventory.", lead: 2.5 },
        { mark: "dock", text: "Dock doors: no double-booking", say: "The dock schedule prevents two trucks being booked at the same door.", lead: 3, ticks: ["Dock & cross-dock"] },
        { mark: "quality", text: "Inspections and damage reports", say: "Quality inspections and damage reports can hold stock until it is checked.", lead: 3, ticks: ["Quality"] },
        { mark: "documents", text: "Proof of delivery and certificates, attached", say: "Delivery papers and certificates are stored right next to the order.", lead: 3, ticks: ["Documents"] },
      ] },
    ],
  },
  {
    id: "plan", title: "Take orders and plan the work", plain: "From order to wave", dur: 60,
    modules: ["Orders", "Planning (waves)", "Replenishment", "Warehouse rules", "Outbound"],
    segs: [
      { kind: "clip", clip: "c05_orders", marks: c05, from: 5.2, to: 53.9, dur: 60, caps: [
        { mark: "orders", text: "All customer orders in one list", say: "All your customer orders live in one list.", lead: 3.5, ticks: ["Orders"] },
        { mark: "order-drawer", text: "Open an order for the full picture", say: "Open an order to see what is ordered, what is reserved, and what is shipped.", lead: 3 },
        { mark: "planning", text: "Planning groups orders into waves", say: "Planning groups orders into waves, for example by carrier cut-off time.", lead: 3.5, ticks: ["Planning (waves)"] },
        { mark: "release", text: "Release a wave — stock is reserved", say: "Release a wave, and stock is reserved for each order.", lead: 3 },
        { mark: "replen", text: "Low pick faces are refilled automatically", say: "When a picking shelf runs low, Stokka suggests refilling it from reserve stock.", lead: 3, ticks: ["Replenishment"] },
        { mark: "rules", text: "Your rules, your way", say: "You decide the rules: how stock is allocated, how big a wave is, when to refill.", lead: 3, ticks: ["Warehouse rules"] },
        { mark: "outbound", text: "New → Allocated → Picking → Packing → Shipped", say: "Outbound shows every order's progress, from new to shipped.", lead: 3, ticks: ["Outbound"] },
      ] },
    ],
  },
  {
    id: "ship", title: "Pick, pack, ship", plain: "Where the daily work happens", dur: 85,
    modules: ["Picking", "Camera scanning", "Voice picking", "Pack station", "Shipping labels", "Manifests"],
    segs: [
      { kind: "clip", clip: "c06_pick", marks: c06, from: 4.6, to: 58.5, dur: 50, caps: [
        { mark: "queue", text: "Pickers see their next task", say: "Pickers see their list of tasks, urgent ones first.", lead: 3.5, ticks: ["Picking"] },
        { mark: "console", text: "Go to the location, scan, confirm", say: "The screen tells them exactly where to go and what to pick.", lead: 3, zoom: [0.62, 0.5, 1.25] },
        { mark: "scan-location", text: "Scan the shelf, then the item", say: "They scan the shelf, then the item, so mistakes are caught on the spot.", lead: 2.5 },
        { mark: "camera", text: "No scanner? Use the phone camera", say: "No scanner gun? The phone camera can read barcodes.", lead: 3, ticks: ["Camera scanning"] },
        { mark: "voice", text: "Hands-free voice picking", say: "Or pick hands-free, using your voice.", lead: 2.5, ticks: ["Voice picking"] },
        { mark: "pack", text: "Pack station: verify every item", say: "At the pack station, every item is checked before the box is closed.", lead: 3, ticks: ["Pack station"] },
        { mark: "carton", text: "Choose the carton, print the label", say: "Choose the box size and print the label.", lead: 3 },
      ] },
      { kind: "clip", clip: "c06b_ship", marks: c06b, from: 0.5, to: 30.2, dur: 35, caps: [
        { mark: "rates", text: "Compare services: cheapest vs. fastest", say: "Shipping compares delivery services for you, and highlights the cheapest and the fastest.", lead: 4, zoom: [0.55, 0.62, 1.2], ticks: ["Shipping labels"] },
        { mark: "label", text: "Buy the label — barcode ready", say: "Buy the label in one click.", lead: 3 },
        { mark: "shipments", text: "Labels, packing slip and BOL", say: "You get the shipping label, the packing slip and the bill of lading.", lead: 3 },
        { mark: "manifests", text: "Close the day with a carrier manifest", say: "At the end of the day, close each carrier with a manifest.", lead: 3, ticks: ["Manifests"] },
      ] },
    ],
  },
  {
    id: "accuracy", title: "Stay accurate and traceable", plain: "Trust your numbers", dur: 60,
    modules: ["Cycle counts", "Lot traceability & recall", "Serial numbers", "Audit log"],
    segs: [
      { kind: "clip", clip: "c07_accuracy", marks: c07, from: 3.8, to: 67.2, dur: 60, caps: [
        { mark: "counts", text: "Cycle counts: check stock without stopping work", say: "Cycle counts let you check stock without closing the warehouse.", lead: 3.5, ticks: ["Cycle counts"] },
        { mark: "scheduled", text: "Schedule a count in seconds", say: "Schedule a count in seconds.", lead: 3 },
        { mark: "blind", text: "Blind count: the counter can't see the system number", say: "It is a blind count: the person counting cannot see what the system expects, so the count is honest.", lead: 3.5, zoom: [0.67, 0.2, 1.3] },
        { mark: "review", text: "Differences go to a manager for approval", say: "Any difference goes to a manager to review, and a second person must approve.", lead: 3.5, zoom: [0.55, 0.2, 1.25] },
        { mark: "trace", text: "Lot traceability: where did it come from?", say: "Lot traceability answers: where did this batch come from, and where did it go?", lead: 3, ticks: ["Lot traceability & recall"] },
        { mark: "trace-lot", text: "Received, on hand, shipped — and recall in a click", say: "Received, on hand, shipped to which customers. If there is a problem, you can recall the lot in one click.", lead: 3.5, zoom: [0.5, 0.45, 1.2] },
        { mark: "serials", text: "Follow individual serial numbers", say: "For valuable items, follow each serial number from receipt to customer.", lead: 3, ticks: ["Serial numbers"] },
        { mark: "audit", text: "Audit log: who did what, and when", say: "And the audit log records who did what, and when.", lead: 3, ticks: ["Audit log"] },
      ] },
    ],
  },
  {
    id: "exceptions", title: "Handle the exceptions", plain: "Returns, transfers, kitting", dur: 30,
    modules: ["Returns", "Stock transfers", "Kitting"],
    segs: [
      { kind: "clip", clip: "c08_exceptions", marks: c08, from: 3.2, to: 50, dur: 30, caps: [
        { mark: "returns", text: "Returns: a clear process", say: "Returns follow a clear process: request, authorise, receive.", lead: 3.5, ticks: ["Returns"] },
        { mark: "authorized", text: "Decide: restock, quarantine or scrap", say: "For each item you decide: restock it, quarantine it, or scrap it.", lead: 3 },
        { mark: "restocked", text: "Only restocked units return to inventory", say: "Only restocked items go back into your stock.", lead: 2.5 },
        { mark: "transfers", text: "Move stock between locations or sites", say: "Transfers move stock between locations or sites.", lead: 3, ticks: ["Stock transfers"] },
        { mark: "kitting", text: "Kits: build bundles from components", say: "Kitting builds bundles from components, and updates stock for you.", lead: 3, ticks: ["Kitting"] },
      ] },
    ],
  },
  {
    id: "optimise", title: "Work smarter", plain: "Test before you change", dur: 50,
    modules: ["What-if simulation", "Labor", "Slotting"],
    segs: [
      { kind: "clip", clip: "c09_optimise", marks: c09, from: 3.5, to: 50.1, dur: 50, caps: [
        { mark: "simulation", text: "What-if: try new rules on a safe copy", say: "The simulation lets you try new rules on a safe copy, before changing anything real.", lead: 3.5, zoom: [0.55, 0.35, 1.2], ticks: ["What-if simulation"] },
        { mark: "sim-wave", text: "Change a rule — see the effect instantly", say: "Change a rule, and see right away how fill rate, waves and refills would change.", lead: 3.5, zoom: [0.55, 0.55, 1.25] },
        { mark: "sim-partial", text: "Current rules vs. new rules, side by side", say: "Current rules and new rules, side by side, with better and worse clearly marked.", lead: 4, zoom: [0.55, 0.6, 1.2] },
        { mark: "labor", text: "Labor: see productivity and assign tasks", say: "Labor management shows each person's productivity, and assigns open tasks automatically.", lead: 3.5, ticks: ["Labor"] },
        { mark: "rules", text: "Rules apply to the whole warehouse", say: "Rules you save apply across the whole warehouse.", lead: 3 },
        { mark: "slotting", text: "Slotting: fast movers up front, slow ones back", say: "Slotting spots fast sellers stuck in reserve, and slow sellers taking up a prime picking shelf, and suggests the swap.", lead: 3, ticks: ["Slotting"] },
      ] },
    ],
  },
  {
    id: "business", title: "Run the business", plain: "Billing and partners", dur: 20,
    modules: ["Billing", "Customers", "Suppliers", "Employees"],
    segs: [
      { kind: "clip", clip: "c10_business", marks: c10, from: 3.5, to: 22.3, dur: 20, caps: [
        { mark: "billing", text: "Bill customers for storage and handling", say: "Billing turns your activity into customer invoices, using your rate card.", lead: 3.5, ticks: ["Billing"] },
        { mark: "customers", text: "Customers", say: "Your customers, with their orders and history.", lead: 2.5, ticks: ["Customers"] },
        { mark: "suppliers", text: "Suppliers", say: "Your suppliers, and how reliable they are.", lead: 2.5, ticks: ["Suppliers"] },
        { mark: "employees", text: "Your team", say: "And your team on the floor.", lead: 2.5, ticks: ["Employees"] },
      ] },
    ],
  },
  {
    id: "anywhere", title: "Anywhere, on any device", plain: "Built for the real world", dur: 45,
    modules: ["Command palette", "Notifications", "Shortcuts", "Settings", "Mobile & installable app", "Works offline", "AI assistant"],
    segs: [
      { kind: "clip", clip: "c11_anywhere", marks: c11, from: 1.5, to: 25, dur: 20, caps: [
        { mark: "cmdk", text: "Search or scan anything", say: "Press Command-K to search or scan anything, anywhere.", lead: 3, ticks: ["Command palette"] },
        { mark: "notifications", text: "Notifications", say: "Notifications keep you up to date.", lead: 3, ticks: ["Notifications"] },
        { mark: "shortcuts", text: "Keyboard shortcuts for power users", say: "Power users get keyboard shortcuts.", lead: 3, ticks: ["Shortcuts"] },
        { mark: "settings", text: "Settings: company, sites, roles, integrations", say: "Settings cover your company, sites, people and integrations.", lead: 3, ticks: ["Settings"] },
      ] },
      { kind: "clip", clip: "c11b_mobile", marks: c11b, from: 0.3, to: 20.5, dur: 17, phone: true, caps: [
        { mark: "mobile-dashboard", text: "On a phone or tablet", say: "It works on phones and tablets, and can be installed like an app.", lead: 1.5, ticks: ["Mobile & installable app"] },
        { mark: "offline", text: "Lost signal? It keeps working", say: "Lose your signal, and it tells you, and keeps working.", lead: 2.5, ticks: ["Works offline"] },
      ] },
      { kind: "card", variant: "ai", dur: 8, title: "Ask the AI assistant", sub: "Ask in plain language. It prepares changes, but nothing happens until you press Confirm. Available when Stokka is connected to your company's server.",
        items: ["“Where is this product?”", "“What is late today?”", "“What should we refill?”"], say: "And an assistant you can simply ask: where is this product, what is late today, what should we refill. It prepares changes, but nothing happens until you confirm.", ticks: ["AI assistant"] },
    ],
  },
  {
    id: "close", title: "One system, every step", plain: "Thank you", dur: 15,
    modules: [],
    segs: [
      { kind: "card", variant: "close", dur: 15, title: "One system. Every step.", sub: "From the truck to the customer's door, Stokka keeps your warehouse simple, accurate and under control.",
        items: ["See everything", "Receive", "Store", "Pick & ship", "Stay accurate", "Run the business"], say: "From the truck to the customer's door, Stokka keeps your warehouse simple, accurate and under control. Let's talk about yours." },
    ],
  },
];

// ── timeline math (do not edit) ──────────────────────────────────────────────
export interface TCap extends Cap { start: number; end: number; segIndex: number }
export interface TSeg { seg: Seg; start: number; dur: number; rate: number; caps: TCap[] }
export interface TChapter { ch: Chapter; start: number; dur: number; segs: TSeg[]; index: number }

const f = (s: number) => Math.round(s * FPS);
export function buildTimeline(): { chapters: TChapter[]; total: number; features: string[] } {
  let cursor = 0;
  const chapters: TChapter[] = CHAPTERS.map((ch, index) => {
    const start = cursor;
    let sc = 0;
    const segs: TSeg[] = ch.segs.map((seg, si) => {
      const sStart = sc;
      const dur = f(seg.dur);
      sc += dur;
      if (seg.kind === "card") return { seg, start: sStart, dur, rate: 1, caps: [{ mark: "", text: seg.title, say: seg.say, ticks: seg.ticks, start: 0, end: dur, segIndex: si } as TCap] };
      const rate = (seg.to - seg.from) / seg.dur;
      const caps: TCap[] = seg.caps.map((c, ci) => {
        const m = seg.marks.find((x) => x.label === c.mark);
        if (!m) throw new Error(`missing mark ${c.mark} in ${seg.clip}`);
        // Caption appears just before the screen actually changes (detected from the footage); falls back to the logged mark.
        const seen = (changes as Record<string, Record<string, number | null>>)[seg.clip]?.[c.mark];
        const at = seen != null ? seen - 0.5 : m.t - 2.0;
        const t = Math.max(0, (at - seg.from) / rate);
        return { ...c, start: f(t), end: 0, segIndex: si };
      });
      caps.forEach((c, i) => { c.end = i < caps.length - 1 ? Math.max(c.start + 20, caps[i + 1].start) : dur; });
      return { seg, start: sStart, dur, rate, caps };
    });
    const dur = f(ch.dur);
    if (sc !== dur) throw new Error(`chapter ${ch.id}: segments total ${sc / FPS}s but chapter is ${ch.dur}s`);
    cursor += dur;
    return { ch, start, dur, segs, index };
  });
  const features = CHAPTERS.flatMap((c) => c.modules);
  return { chapters, total: cursor, features };
}
