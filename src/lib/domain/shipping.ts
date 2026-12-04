import type { Address, Order, Product } from "@/types";

/* ───────────── Cartonization ───────────── */

export interface CartonType { code: string; name: string; l: number; w: number; h: number; maxKg: number; tareKg: number }
export const CARTONS: CartonType[] = [
  { code: "S", name: "Small box", l: 24, w: 18, h: 10, maxKg: 5, tareKg: 0.15 },
  { code: "M", name: "Medium box", l: 36, w: 28, h: 18, maxKg: 12, tareKg: 0.3 },
  { code: "L", name: "Large box", l: 50, w: 38, h: 28, maxKg: 20, tareKg: 0.55 },
  { code: "XL", name: "Extra-large box", l: 70, w: 50, h: 40, maxKg: 30, tareKg: 0.9 },
];
const FILL = 0.8; // usable share of a carton's volume once dunnage is allowed for
const vol = (d: { l: number; w: number; h: number }) => d.l * d.w * d.h;
const sortedDims = (d: { l: number; w: number; h: number }) => [d.l, d.w, d.h].sort((a, b) => b - a);
const fitsInside = (item: { l: number; w: number; h: number }, c: CartonType) => {
  const a = sortedDims(item);
  const b = sortedDims(c);
  return a[0] <= b[0] && a[1] <= b[1] && a[2] <= b[2];
};

export interface PackItem { productId: string; sku: string; productName: string; quantity: number; l: number; w: number; h: number; kg: number; hazmat?: boolean }
export interface PackedCarton { type: CartonType; items: { productId: string; sku: string; productName: string; quantity: number }[]; goodsKg: number; weightKg: number; fillPct: number; hazmat: boolean }
export interface PackResult { cartons: PackedCarton[]; unpackable: PackItem[] }

/**
 * Greedy first-fit-decreasing packing by volume with weight limits, then each carton is right-sized
 * to the smallest box that holds its contents. Items larger than the biggest box are returned as
 * `unpackable` (they ship as freight, not parcel).
 */
export function cartonize(items: PackItem[], types: CartonType[] = CARTONS): PackResult {
  const biggest = [...types].sort((a, b) => vol(b) - vol(a))[0];
  const unpackable: PackItem[] = [];
  const open: { items: Map<string, PackedCarton["items"][number]>; vol: number; kg: number; hazmat: boolean }[] = [];
  const cap = FILL * vol(biggest);

  const packable = items.filter((i) => {
    const ok = i.quantity > 0 && fitsInside(i, biggest) && i.kg <= biggest.maxKg - biggest.tareKg && vol(i) <= cap;
    if (!ok && i.quantity > 0) unpackable.push(i);
    return ok;
  });

  for (const it of [...packable].sort((a, b) => vol(b) - vol(a) || b.kg - a.kg)) {
    let left = it.quantity;
    const unitVol = vol(it);
    for (const c of open) {
      if (left <= 0) break;
      const byVol = Math.floor((cap - c.vol) / unitVol);
      const byKg = it.kg > 0 ? Math.floor((biggest.maxKg - biggest.tareKg - c.kg) / it.kg) : left;
      const n = Math.min(left, byVol, byKg);
      if (n > 0) { add(c, it, n); left -= n; }
    }
    while (left > 0) {
      const c = { items: new Map(), vol: 0, kg: 0, hazmat: false };
      open.push(c);
      const n = Math.max(1, Math.min(left, Math.floor(cap / unitVol), it.kg > 0 ? Math.floor((biggest.maxKg - biggest.tareKg) / it.kg) : left));
      add(c, it, n);
      left -= n;
    }
  }

  const cartons = open.map((c) => {
    const type = [...types].sort((a, b) => vol(a) - vol(b)).find((t) => FILL * vol(t) >= c.vol && c.kg <= t.maxKg - t.tareKg && [...c.items.values()].every((x) => fitsInside(packable.find((p) => p.productId === x.productId)!, t))) ?? biggest;
    return { type, items: [...c.items.values()], goodsKg: round(c.kg), weightKg: round(c.kg + type.tareKg), fillPct: Math.round((c.vol / (FILL * vol(type))) * 100), hazmat: c.hazmat };
  });
  return { cartons, unpackable };
}
function add(c: { items: Map<string, { productId: string; sku: string; productName: string; quantity: number }>; vol: number; kg: number; hazmat: boolean }, it: PackItem, n: number) {
  const cur = c.items.get(it.productId);
  c.items.set(it.productId, { productId: it.productId, sku: it.sku, productName: it.productName, quantity: (cur?.quantity ?? 0) + n });
  c.vol += vol(it) * n;
  c.kg += it.kg * n;
  c.hazmat = c.hazmat || !!it.hazmat;
}
const round = (n: number) => Math.round(n * 100) / 100;

export const packItemsFor = (order: Pick<Order, "lines">, products: Product[]): PackItem[] =>
  order.lines.map((l) => {
    const p = products.find((x) => x.id === l.productId);
    return { productId: l.productId, sku: l.sku, productName: l.productName, quantity: l.quantity, l: p?.dimensions.length ?? 20, w: p?.dimensions.width ?? 15, h: p?.dimensions.height ?? 10, kg: p?.weightKg ?? 0.5, hazmat: p?.storage === "hazmat" };
  });

/* ───────────── Rate shopping ───────────── */

export interface ServiceDef { carrier: string; service: string; base: number; perKg: number; days: number; maxKg: number; hazmat: boolean }
export const SERVICES: ServiceDef[] = [
  { carrier: "UPS", service: "Ground", base: 7.9, perKg: 0.62, days: 5, maxKg: 68, hazmat: true },
  { carrier: "UPS", service: "2nd Day Air", base: 16, perKg: 1.4, days: 2, maxKg: 68, hazmat: false },
  { carrier: "UPS", service: "Next Day Air", base: 31, perKg: 2.6, days: 1, maxKg: 68, hazmat: false },
  { carrier: "FedEx", service: "Ground", base: 7.4, perKg: 0.64, days: 5, maxKg: 68, hazmat: true },
  { carrier: "FedEx", service: "Express Saver", base: 18, perKg: 1.5, days: 3, maxKg: 68, hazmat: false },
  { carrier: "FedEx", service: "Priority Overnight", base: 34, perKg: 2.8, days: 1, maxKg: 68, hazmat: false },
  { carrier: "USPS", service: "Priority Mail", base: 6.5, perKg: 0.9, days: 3, maxKg: 31.7, hazmat: false },
];
export const HAZMAT_SURCHARGE = 12;

const REGION: Record<string, number> = {};
const setRegion = (n: number, states: string) => states.split(" ").forEach((s) => (REGION[s] = n));
setRegion(0, "WA OR CA NV AK HI");
setRegion(1, "ID UT AZ MT WY CO NM");
setRegion(2, "ND SD NE KS OK TX");
setRegion(3, "MN IA MO AR LA");
setRegion(4, "WI IL MI IN OH KY TN MS AL");
setRegion(5, "PA NY NJ CT MA RI VT NH ME MD DE DC VA WV NC SC GA FL");
export const ORIGIN_STATE: Record<string, string> = { "WH-ATL": "GA", "WH-DAL": "TX", "WH-RNO": "NV" };
/** Shipping zone 2 (nearest) to 8 (coast to coast) from the region distance. */
export const zoneFor = (fromState: string, to: Address) => 2 + Math.min(6, Math.abs((REGION[fromState] ?? 3) - (REGION[to.state] ?? 3)) + (fromState === to.state ? 0 : 1));

export interface RateOption { carrier: string; service: string; cost: number; days: number; zone: number; cheapest?: boolean; fastest?: boolean; breakdown: string }

export function rateShop(cartons: Pick<PackedCarton, "weightKg" | "type" | "hazmat">[], fromState: string, to: Address): RateOption[] {
  const zone = zoneFor(fromState, to);
  const factor = 1 + 0.18 * (zone - 2);
  const anyHaz = cartons.some((c) => c.hazmat);
  const opts: RateOption[] = [];
  for (const s of SERVICES) {
    if (cartons.some((c) => c.weightKg > s.maxKg) || (anyHaz && !s.hazmat) || cartons.length === 0) continue;
    let cost = 0;
    for (const c of cartons) {
      const dim = (c.type.l * c.type.w * c.type.h) / 5000; // dimensional weight, kg
      const billable = Math.max(c.weightKg, dim);
      cost += (s.base + s.perKg * billable) * factor + (c.hazmat ? HAZMAT_SURCHARGE : 0);
    }
    opts.push({ carrier: s.carrier, service: s.service, cost: round(cost), days: s.days + (zone > 6 ? 1 : 0), zone, breakdown: `${cartons.length} carton${cartons.length === 1 ? "" : "s"} · zone ${zone}${anyHaz ? " · hazmat surcharge" : ""}` });
  }
  opts.sort((a, b) => a.cost - b.cost || a.days - b.days);
  if (opts.length) {
    opts[0].cheapest = true;
    [...opts].sort((a, b) => a.days - b.days || a.cost - b.cost)[0].fastest = true;
  }
  return opts;
}

/* ───────────── Tracking numbers and ZPL ───────────── */

export function trackingNumber(carrier: string, seq: number): string {
  const n = String(seq).padStart(8, "0");
  if (carrier === "UPS") return `1Z999AA1${n}${String(seq % 10)}`.slice(0, 18);
  if (carrier === "FedEx") return `7${String(seq).padStart(11, "0")}`.slice(0, 12);
  return `9400${String(seq).padStart(18, "0")}`.slice(0, 22);
}

const zplSafe = (s: string) => s.replace(/[\^~\\]/g, " ").slice(0, 40);

/** 4×6 inch shipping label in ZPL II (203 dpi). Values are stripped of ZPL control characters. */
export function labelZpl(o: { from: { name: string; city: string; state: string }; to: Address & { name: string }; carrier: string; service: string; tracking: string; seq: number; of: number; orderId: string; weightKg: number }): string {
  return [
    "^XA", "^PW812", "^LL1218", "^CI28",
    `^FO30,30^A0N,28,28^FDFROM: ${zplSafe(o.from.name)}, ${zplSafe(o.from.city)} ${zplSafe(o.from.state)}^FS`,
    "^FO30,80^GB750,3,3^FS",
    `^FO30,100^A0N,34,34^FDSHIP TO:^FS`,
    `^FO30,145^A0N,44,44^FD${zplSafe(o.to.name)}^FS`,
    `^FO30,200^A0N,38,38^FD${zplSafe(o.to.line1)}^FS`,
    `^FO30,245^A0N,38,38^FD${zplSafe(o.to.city)}, ${zplSafe(o.to.state)} ${zplSafe(o.to.postalCode)}^FS`,
    "^FO30,310^GB750,3,3^FS",
    `^FO30,330^A0N,60,60^FD${zplSafe(o.carrier)} ${zplSafe(o.service)}^FS`,
    `^FO30,410^A0N,30,30^FDOrder ${zplSafe(o.orderId)}  Carton ${o.seq}/${o.of}  ${o.weightKg.toFixed(2)} kg^FS`,
    "^BY3,3,220",
    `^FO60,500^BCN,220,Y,N,N^FD${zplSafe(o.tracking)}^FS`,
    "^XZ",
  ].join("\n");
}

/* ───────────── Documents ───────────── */

export const escapeHtml = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const page = (title: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>body{font:13px/1.5 system-ui,sans-serif;margin:2rem;color:#0f172a}h1{font-size:18px}table{border-collapse:collapse;width:100%;margin:1rem 0}th,td{border:1px solid #cbd5e1;padding:.35rem .6rem;text-align:left}th{background:#f1f5f9}.r{text-align:right}</style></head><body>${body}</body></html>`;

export function packingSlipHtml(order: Pick<Order, "id" | "customerName" | "shippingAddress" | "createdAt">, shipment: { id: string; carrier: string; service: string; cartons: { seq: number; tracking: string; items: { sku: string; productName: string; quantity: number }[] }[] }): string {
  const a = order.shippingAddress;
  const rows = shipment.cartons.flatMap((c) => c.items.map((i) => `<tr><td>${c.seq}</td><td>${escapeHtml(i.sku)}</td><td>${escapeHtml(i.productName)}</td><td class="r">${i.quantity}</td></tr>`)).join("");
  return page(`Packing slip ${order.id}`, `<h1>Packing slip: ${escapeHtml(order.id)}</h1><p><strong>${escapeHtml(order.customerName)}</strong><br>${escapeHtml(a.line1)}<br>${escapeHtml(a.city)}, ${escapeHtml(a.state)} ${escapeHtml(a.postalCode)}</p><p>Shipment ${escapeHtml(shipment.id)} · ${escapeHtml(shipment.carrier)} ${escapeHtml(shipment.service)}</p><table><tr><th>Carton</th><th>SKU</th><th>Item</th><th class="r">Qty</th></tr>${rows}</table><p>Tracking: ${shipment.cartons.map((c) => escapeHtml(c.tracking)).join(", ")}</p>`);
}

export function manifestHtml(carrier: string, site: string, shipments: { id: string; orderId: string; cartons: { tracking: string; weightKg: number }[] }[], dateIso: string): string {
  const rows = shipments.flatMap((s) => s.cartons.map((c) => `<tr><td>${escapeHtml(s.id)}</td><td>${escapeHtml(s.orderId)}</td><td>${escapeHtml(c.tracking)}</td><td class="r">${c.weightKg.toFixed(2)}</td></tr>`)).join("");
  const kg = shipments.reduce((t, s) => t + s.cartons.reduce((a, c) => a + c.weightKg, 0), 0);
  const cartons = shipments.reduce((t, s) => t + s.cartons.length, 0);
  return page(`${carrier} manifest`, `<h1>${escapeHtml(carrier)} pickup manifest</h1><p>${escapeHtml(site)} · ${escapeHtml(dateIso)}</p><table><tr><th>Shipment</th><th>Order</th><th>Tracking</th><th class="r">Kg</th></tr>${rows}</table><p><strong>${cartons}</strong> cartons · <strong>${kg.toFixed(2)}</strong> kg · ${shipments.length} shipments</p><p>Driver signature: ______________________</p>`);
}

export function bolHtml(o: { id: string; site: string; carrier: string; consignee: Address & { name: string }; cartons: number; weightKg: number; orderIds: string[]; dateIso: string }): string {
  return page(`BOL ${o.id}`, `<h1>Bill of lading ${escapeHtml(o.id)}</h1><p>Shipper: ${escapeHtml(o.site)} · Carrier: ${escapeHtml(o.carrier)} · ${escapeHtml(o.dateIso)}</p><p>Consignee: <strong>${escapeHtml(o.consignee.name)}</strong>, ${escapeHtml(o.consignee.line1)}, ${escapeHtml(o.consignee.city)}, ${escapeHtml(o.consignee.state)} ${escapeHtml(o.consignee.postalCode)}</p><table><tr><th>Orders</th><th class="r">Cartons</th><th class="r">Weight (kg)</th></tr><tr><td>${o.orderIds.map(escapeHtml).join(", ")}</td><td class="r">${o.cartons}</td><td class="r">${o.weightKg.toFixed(2)}</td></tr></table><p>Received in apparent good order. Shipper signature: ____________ Carrier signature: ____________</p>`);
}
