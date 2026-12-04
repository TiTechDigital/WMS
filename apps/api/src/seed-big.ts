import { randomUUID } from "node:crypto";
import { getSeed } from "@/data";
import { createRng } from "@/lib/random";
import { createPool, withTx, type Db, type Tx } from "./db.js";
import { appendPlan, buildDemoLayout } from "./services/demo-layout.js";
import type { ZoneSpec } from "./services/plan.js";

/**
 * A year of believable activity for an existing company: a large catalog, stock in several sites with lots and
 * expiry dates, supplier deliveries, and thousands of customer orders in every status.
 *
 * It is written straight to the tables in bulk (a remote database makes row-by-row inserts take minutes), but every
 * number is built the way the application builds it: stock only changes through ledger entries whose running
 * balance is exact, reservations add up to `reserved`, and shipped orders left the warehouse through the ledger.
 * Everything is generated from a fixed seed, so two runs produce the same data.
 */
export interface BigOptions { slug?: string; products?: number; orders?: number; days?: number; seed?: number; now?: Date }
export interface BigResult { skipped?: boolean; products: number; locations: number; stockRows: number; ledgerEntries: number; orders: number; inboundDocs: number }

const DAY = 86_400_000;
const HOUR = 3_600_000;

type Col = [name: string, pgType: string];

/** Insert many rows with one statement per few thousand. `unnest ... with ordinality` keeps the order, so serial ids follow it. */
async function bulk(tx: Tx, table: string, cols: Col[], rows: unknown[][], tail = "") {
  const names = cols.map((c) => c[0]);
  for (let i = 0; i < rows.length; i += 2000) {
    const part = rows.slice(i, i + 2000);
    const arrays = cols.map((_, c) => part.map((r) => r[c]));
    const src = cols.map(([, t], c) => `$${c + 1}::${t}[]`).join(", ");
    await tx.query(
      `INSERT INTO ${table}(${names.join(", ")}) SELECT ${names.map((n) => `t.${n}`).join(", ")} FROM unnest(${src}) WITH ORDINALITY AS t(${names.join(", ")}, ord) ORDER BY t.ord ${tail}`,
      arrays
    );
  }
}

interface Row { id: string; site: number; prod: number; loc: number; lot: string; expires: Date | null; hold: string | null; total: number; reserved: number }
interface Ev { t: number; row: number; delta: number; reason: string; ref: string | null }
interface OrderLine { id: string; prod: number; qty: number }
interface Order { id: string; number: string; site: number; customer: string; priority: string; createdAt: number; shippedAt: number | null; status: "new" | "allocated" | "picked" | "shipped" | "cancelled"; lines: OrderLine[] }

const pad = (n: number, w: number) => String(n).padStart(w, "0");

export async function seedBig(db: Db, opts: BigOptions = {}): Promise<BigResult> {
  const slug = opts.slug ?? "demo";
  const nProducts = opts.products ?? 1200;
  const nOrders = opts.orders ?? 4000;
  const days = opts.days ?? 365;
  const now = (opts.now ?? new Date()).getTime();
  const t0 = now - days * DAY;
  const rng = createRng(opts.seed ?? 20240607);
  const base = getSeed();

  const tenant = (await db.query("SELECT id FROM tenants WHERE slug = $1", [slug])).rows[0];
  if (!tenant) throw new Error(`There is no company with the code "${slug}". Create it first.`);
  const tenantId = tenant.id as string;
  if ((await db.query("SELECT 1 FROM audit_log WHERE tenant_id = $1 AND action = 'seed.big'", [tenantId])).rowCount)
    return { skipped: true, products: 0, locations: 0, stockRows: 0, ledgerEntries: 0, orders: 0, inboundDocs: 0 };
  const sites = (await db.query("SELECT id, code FROM sites WHERE tenant_id = $1 ORDER BY code", [tenantId])).rows as { id: string; code: string }[];
  if (!sites.length) throw new Error("The company has no sites.");
  const adminId = ((await db.query("SELECT id FROM users WHERE tenant_id = $1 AND role = 'Admin' AND active ORDER BY created_at LIMIT 1", [tenantId])).rows[0]?.id ?? null) as string | null;

  /* ── Catalog: variants of the base products, so names, costs and weights stay realistic ── */
  const VARIANTS = ["Small", "Medium", "Large", "XL", "Black", "White", "Blue", "Red", "Green", "Grey", "6-pack", "12-pack", "24-pack", "Bulk", "Travel", "Pro", "Lite", "Eco", "Plus", "Max"];
  interface P { id: string; sku: string; name: string; barcode: string; cases: number; weight: number; cost: number; price: number; min: number; max: number; perishable: boolean; supplier: string }
  const supplierName = new Map(base.suppliers.map((s) => [s.id, s.name]));
  const products: P[] = [];
  for (let i = 0; i < nProducts; i++) {
    const b = base.products[i % base.products.length];
    const round = Math.floor(i / base.products.length);
    const cost = Number((b.unitCost * rng.float(0.7, 1.4)).toFixed(2));
    const min = Math.max(5, Math.round(b.minStock * rng.float(0.5, 1.5)));
    products.push({
      id: randomUUID(), sku: `BX-${pad(i + 1, 5)}`,
      name: `${b.name} – ${VARIANTS[(i * 7 + round) % VARIANTS.length]}${round ? ` ${round + 1}` : ""}`,
      barcode: `59${pad(1_000_000_000 + i * 7, 10)}0`.slice(0, 13),
      cases: b.unitsPerCase, weight: Number((Math.max(0.01, b.weightKg * rng.float(0.8, 1.3))).toFixed(3)),
      cost, price: Number((cost * rng.float(1.2, 1.9)).toFixed(2)), min, max: min + rng.int(60, 600),
      perishable: b.category === "Food & Beverage" || b.category === "Health & Beauty",
      supplier: supplierName.get(b.supplierId) ?? base.suppliers[i % base.suppliers.length].name,
    });
  }

  /* ── Stock rows: each product lives in one to three sites, in one or two lots ── */
  // Four zones of racks per site. Every location is a slot (bay and level) of a rack, so the whole set can be drawn on the floor plan.
  const BIG_ZONES = [
    { code: "PA", name: "Pick Annex", type: "pick-bin", racks: 9, bays: 10, levels: 5, cap: 400 },
    { code: "PH", name: "Pallet Hall", type: "pallet", racks: 5, bays: 10, levels: 5, cap: 1600 },
    { code: "BY", name: "Bulk Yard", type: "bulk", racks: 8, bays: 10, levels: 1, cap: 4000 },
    { code: "CR", name: "Cold Room", type: "cold", racks: 1, bays: 10, levels: 4, cap: 900 },
  ] as const;
  const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
  const locs = sites.map((_, si) => BIG_ZONES.flatMap((z) => range(z.racks).flatMap((r) => range(z.bays).flatMap((bay) => range(z.levels).map((level) => ({
    id: randomUUID(), site: si, code: `${z.code}${r}-${pad(bay, 2)}-${pad(level, 2)}`, type: z.type as string, cap: z.cap, used: 0, rack: `${z.code}${r}`, bay, level,
  }))))));
  const locsOf = (si: number, types: readonly string[]) => locs[si].filter((l) => types.includes(l.type));

  const rows: Row[] = [];
  let lotSeq = 0;
  const byKey = new Map<string, number[]>();
  const prodsBySite: number[][] = sites.map(() => []);
  products.forEach((p, pi) => {
    const nSites = rng.chance(0.55) ? 1 : rng.chance(0.7) ? 2 : Math.min(3, sites.length);
    for (const si of rng.shuffle(sites.map((_, i) => i)).slice(0, Math.min(nSites, sites.length))) {
      prodsBySite[si].push(pi);
      const lots = p.perishable ? rng.int(1, 3) : rng.int(1, 2);
      for (let l = 0; l < lots; l++) {
        const where = p.perishable && rng.chance(0.4) ? locsOf(si, ["cold"]) : locsOf(si, ["pick-bin", "pallet", "bulk"]);
        const loc = rng.pick(where);
        // The first lot is always sellable, so every product can be shipped; later perishable lots may be old or on hold.
        let expires: Date | null = null; let hold: string | null = null;
        if (p.perishable) {
          const offset = l === 0 ? rng.int(60, 400) : rng.int(-25, 420);
          expires = new Date(now + offset * DAY);
          if (l > 0 && offset < 0) hold = "expired";
        }
        if (l > 0 && !hold && rng.chance(0.02)) hold = rng.pick(["quarantine", "qc_hold", "damaged"]);
        const id = rows.length;
        rows.push({ id: randomUUID(), site: si, prod: pi, loc: locs[si].indexOf(loc), lot: `B${pad(rng.int(1, 12), 2)}-${pad(++lotSeq, 5)}`, expires, hold, total: 0, reserved: 0 });
        const key = `${si}|${pi}`;
        byKey.set(key, [...(byKey.get(key) ?? []), id]);
      }
    }
  });
  const events: Ev[] = [];
  const post = (row: number, t: number, delta: number, reason: string, ref: string | null) => { rows[row].total += delta; events.push({ t, row, delta, reason, ref }); };
  rows.forEach((r, i) => post(i, t0 + rng.int(0, 3 * 24) * HOUR, rng.int(20, 260), "Opening balance", "OPENING"));

  /* ── Orders and their ages ── */
  const SITE_W = sites.map((_, i) => [i, [50, 30, 20][i] ?? 10] as [number, number]);
  const orders: Order[] = [];
  const stamps = Array.from({ length: nOrders }, () => t0 + 7 * DAY + (now - t0 - 7 * DAY) * Math.pow(rng.next(), 0.8)).sort((a, b) => a - b);
  stamps.forEach((createdAt, i) => {
    const site = rng.weighted(SITE_W);
    const wanted = rng.weighted([[1, 30], [2, 30], [3, 20], [4, 10], [5, 6], [6, 4]]);
    const picked = new Set<number>();
    for (let k = 0; k < wanted * 3 && picked.size < wanted; k++) picked.add(rng.pick(prodsBySite[site]));
    const age = (now - createdAt) / DAY;
    const status = age > 10 ? rng.weighted<Order["status"]>([["shipped", 93], ["cancelled", 7]])
      : age > 3 ? rng.weighted<Order["status"]>([["shipped", 70], ["picked", 10], ["allocated", 10], ["cancelled", 5], ["new", 5]])
      : rng.weighted<Order["status"]>([["new", 30], ["allocated", 30], ["picked", 20], ["shipped", 15], ["cancelled", 5]]);
    let shippedAt: number | null = null;
    let st: Order["status"] = status;
    if (status === "shipped") {
      shippedAt = createdAt + rng.int(4, 60) * HOUR;
      if (shippedAt > now - 60_000) { st = "picked"; shippedAt = null; }
    }
    orders.push({
      id: randomUUID(), number: `SO-B-${pad(i + 1, 6)}`, site, customer: rng.pick(base.customers).name,
      priority: rng.weighted<string>([["normal", 70], ["high", 15], ["low", 10], ["urgent", 5]]), createdAt, shippedAt, status: st,
      lines: [...picked].map((prod) => ({ id: randomUUID(), prod, qty: rng.weighted([[rng.int(1, 4), 50], [rng.int(5, 12), 35], [rng.int(13, 30), 15]]) })),
    });
  });

  const sellable = (r: Row, at: number) => !r.hold && (!r.expires || r.expires.getTime() > at);
  const fefo = (ids: number[], at: number) => ids.filter((i) => sellable(rows[i], at)).sort((a, b) => (rows[a].expires?.getTime() ?? Infinity) - (rows[b].expires?.getTime() ?? Infinity) || a - b);

  // Shipments in the order they happened. When a row runs short, a supplier delivery arrives just before.
  const deliveries: { t: number; site: number; row: number; qty: number; prod: number }[] = [];
  for (const o of orders.filter((x) => x.status === "shipped").sort((a, b) => a.shippedAt! - b.shippedAt!)) {
    for (const l of o.lines) {
      const cand = fefo(byKey.get(`${o.site}|${l.prod}`) ?? [], o.shippedAt!);
      let need = l.qty;
      for (const c of cand) { if (!need) break; const take = Math.min(need, rows[c].total); if (take > 0) { post(c, o.shippedAt!, -take, "Shipment", o.number); need -= take; } }
      if (need > 0) {
        const c = cand[0];
        const qty = Math.max(need * 2, rng.int(100, 500));
        const t = Math.max(t0 + HOUR, o.shippedAt! - rng.int(2, 48) * HOUR);
        post(c, t, qty, "Receipt", null);
        deliveries.push({ t, site: o.site, row: c, qty, prod: l.prod });
        post(c, o.shippedAt!, -need, "Shipment", o.number);
      }
    }
  }

  // The present: open orders reserve what is free. If there is not enough, the order simply waits as "new".
  for (const o of orders.filter((x) => x.status === "allocated" || x.status === "picked")) {
    const plan: { line: OrderLine; row: number; qty: number }[] = [];
    const free = new Map<number, number>();
    let ok = true;
    for (const l of o.lines) {
      let need = l.qty;
      for (const c of fefo(byKey.get(`${o.site}|${l.prod}`) ?? [], now)) {
        const avail = (free.get(c) ?? rows[c].total - rows[c].reserved);
        const take = Math.min(need, avail);
        if (take > 0) { plan.push({ line: l, row: c, qty: take }); free.set(c, avail - take); need -= take; }
        if (!need) break;
      }
      if (need > 0) { ok = false; break; }
    }
    if (!ok) { o.status = "new"; continue; }
    for (const p of plan) rows[p.row].reserved += p.qty;
    (o as Order & { plan?: typeof plan }).plan = plan;
  }

  /* ── Order the ledger in time and compute exact running balances ── */
  const order = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || a.i - b.i);
  const running = new Array<number>(rows.length).fill(0);
  const refDoc = new Map<string, string>();
  const docs = new Map<string, { number: string; site: number; supplier: string; t: number; lines: Map<number, number> }>();
  let docSeq = 0;
  const ledger = order.map(({ e }) => {
    running[e.row] += e.delta;
    if (running[e.row] < 0) throw new Error("Internal error: the generated ledger would go negative.");
    return e;
  });
  for (const d of deliveries) {
    const key = `${d.site}|${Math.floor(d.t / (7 * DAY))}`;
    let doc = docs.get(key);
    if (!doc) { doc = { number: `ASN-B-${pad(++docSeq, 5)}`, site: d.site, supplier: products[d.prod].supplier, t: d.t, lines: new Map() }; docs.set(key, doc); }
    doc.t = Math.min(doc.t, d.t);
    doc.lines.set(d.prod, (doc.lines.get(d.prod) ?? 0) + d.qty);
    refDoc.set(`${d.row}|${d.t}|${d.qty}`, doc.number);
  }
  for (let i = 0; i < rows.length; i++) if (running[i] !== rows[i].total) throw new Error("Internal error: totals and ledger disagree.");

  /* ── Write everything ── */
  return withTx(db, async (tx) => {
    await bulk(tx, "products", [["id", "uuid"], ["tenant_id", "uuid"], ["sku", "text"], ["name", "text"], ["barcode", "text"], ["units_per_case", "int"], ["weight_kg", "numeric"], ["unit_cost", "numeric"], ["unit_price", "numeric"], ["min_stock", "int"], ["max_stock", "int"]],
      products.map((p) => [p.id, tenantId, p.sku, p.name, p.barcode, p.cases, p.weight, p.cost, p.price, p.min, p.max]));

    // Draw the racks on each site's floor plan (below any plan already there), then create the locations inside them.
    const rackId = new Map<string, string>();
    for (let si = 0; si < sites.length; si++) {
      await buildDemoLayout(tx, tenantId, sites[si]);
      const specs: ZoneSpec[] = BIG_ZONES.map((z) => ({ code: z.code, name: z.name, type: z.type, racks: range(z.racks).map((r) => ({ prefix: `${z.code}${r}`, label: `${z.name} ${r}`, bays: z.bays, levels: z.levels, type: z.type, capacity: z.cap })) }));
      for (const [prefix, id] of await appendPlan(tx, tenantId, sites[si].id, specs)) rackId.set(`${si}|${prefix}`, id);
    }
    // A location's capacity grows to hold what was put in it.
    const used = new Map<string, number>();
    for (const r of rows) { const k = locs[r.site][r.loc].id; used.set(k, (used.get(k) ?? 0) + r.total); }
    await bulk(tx, "locations", [["id", "uuid"], ["tenant_id", "uuid"], ["site_id", "uuid"], ["code", "text"], ["type", "text"], ["capacity", "int"], ["layout_item_id", "uuid"], ["bay", "int"], ["level", "int"]],
      locs.flatMap((list, si) => list.map((l) => [l.id, tenantId, sites[si].id, l.code, l.type, Math.max(l.cap, Math.ceil((used.get(l.id) ?? 0) * 1.25)), rackId.get(`${si}|${l.rack}`), l.bay, l.level])));

    await bulk(tx, "inventory", [["id", "uuid"], ["tenant_id", "uuid"], ["site_id", "uuid"], ["product_id", "uuid"], ["location_id", "uuid"], ["lot", "text"], ["expires_at", "timestamptz"], ["total", "int"], ["reserved", "int"], ["hold", "text"]],
      rows.map((r) => [r.id, tenantId, sites[r.site].id, products[r.prod].id, locs[r.site][r.loc].id, r.lot, r.expires, r.total, r.reserved, r.hold]));

    // Inbound documents behind the deliveries, plus some still on their way.
    const inboundDocs: unknown[][] = []; const inboundLines: unknown[][] = [];
    for (const d of docs.values()) {
      const id = randomUUID();
      inboundDocs.push([id, tenantId, sites[d.site].id, d.number, `PO-B-${d.number.slice(-5)}`, d.supplier, "received", new Date(d.t), adminId, new Date(d.t - 2 * DAY)]);
      for (const [prod, qty] of d.lines) inboundLines.push([randomUUID(), tenantId, id, products[prod].id, qty, qty]);
    }
    for (let i = 0; i < 40; i++) {
      const si = rng.int(0, sites.length - 1); const id = randomUUID(); const status = i < 12 ? "receiving" : "expected";
      const num = `ASN-B-${pad(++docSeq, 5)}`; const sup = rng.pick(base.suppliers).name;
      inboundDocs.push([id, tenantId, sites[si].id, num, `PO-B-${pad(docSeq, 5)}`, sup, status, new Date(now + (status === "receiving" ? -rng.int(1, 20) * HOUR : rng.int(1, 14) * DAY)), adminId, new Date(now - rng.int(1, 9) * DAY)]);
      for (const pi of new Set(Array.from({ length: rng.int(1, 5) }, () => rng.pick(prodsBySite[si])))) inboundLines.push([randomUUID(), tenantId, id, products[pi].id, rng.int(24, 400), 0]);
    }
    await bulk(tx, "inbound_orders", [["id", "uuid"], ["tenant_id", "uuid"], ["site_id", "uuid"], ["number", "text"], ["po_number", "text"], ["supplier", "text"], ["status", "text"], ["expected_at", "timestamptz"], ["created_by", "uuid"], ["created_at", "timestamptz"]], inboundDocs);
    await bulk(tx, "inbound_lines", [["id", "uuid"], ["tenant_id", "uuid"], ["inbound_id", "uuid"], ["product_id", "uuid"], ["expected_qty", "int"], ["received_qty", "int"]], inboundLines);

    // The ledger, in time order, each entry with its exact balance.
    const bal = new Array<number>(rows.length).fill(0);
    await bulk(tx, "ledger", [["tenant_id", "uuid"], ["site_id", "uuid"], ["inventory_id", "uuid"], ["product_id", "uuid"], ["location_id", "uuid"], ["lot", "text"], ["delta", "int"], ["balance", "int"], ["reason", "text"], ["ref", "text"], ["actor_user_id", "uuid"], ["created_at", "timestamptz"]],
      ledger.map((e) => {
        const r = rows[e.row]; bal[e.row] += e.delta;
        const ref = e.reason === "Receipt" ? (refDoc.get(`${e.row}|${e.t}|${e.delta}`) ?? null) : e.ref;
        return [tenantId, sites[r.site].id, r.id, products[r.prod].id, locs[r.site][r.loc].id, r.lot, e.delta, bal[e.row], e.reason, ref, adminId, new Date(e.t)];
      }));

    await bulk(tx, "orders", [["id", "uuid"], ["tenant_id", "uuid"], ["site_id", "uuid"], ["number", "text"], ["customer", "text"], ["status", "text"], ["priority", "text"], ["created_by", "uuid"], ["created_at", "timestamptz"], ["shipped_at", "timestamptz"]],
      orders.map((o) => [o.id, tenantId, sites[o.site].id, o.number, o.customer, o.status, o.priority, adminId, new Date(o.createdAt), o.shippedAt ? new Date(o.shippedAt) : null]));
    await bulk(tx, "order_lines", [["id", "uuid"], ["tenant_id", "uuid"], ["order_id", "uuid"], ["product_id", "uuid"], ["quantity", "int"]],
      orders.flatMap((o) => o.lines.map((l) => [l.id, tenantId, o.id, products[l.prod].id, l.qty])));

    const reservations: unknown[][] = []; const tasks: unknown[][] = [];
    const staff = base.employees.slice(0, 20);
    for (const o of orders) {
      if (o.status !== "allocated" && o.status !== "picked" && o.status !== "shipped") continue;
      let status = "completed"; let who: (typeof staff)[number] | null = rng.pick(staff); let started: Date | null = new Date(o.createdAt + 2 * HOUR);
      if (o.status === "allocated") { status = rng.weighted<string>([["queued", 60], ["in_progress", 30], ["paused", 10]]); if (status === "queued") { who = null; started = null; } }
      tasks.push([randomUUID(), tenantId, sites[o.site].id, o.id, `PICK-${o.number}`, status, who?.id ?? null, who?.name ?? null, new Date(o.createdAt + HOUR), started]);
      for (const p of ((o as Order & { plan?: { line: OrderLine; row: number; qty: number }[] }).plan ?? [])) {
        const pickedQty = o.status === "picked" ? p.qty : status === "in_progress" ? rng.int(0, p.qty) : 0;
        reservations.push([randomUUID(), tenantId, p.line.id, rows[p.row].id, p.qty, o.status === "picked", pickedQty]);
      }
    }
    await bulk(tx, "pick_tasks", [["id", "uuid"], ["tenant_id", "uuid"], ["site_id", "uuid"], ["order_id", "uuid"], ["number", "text"], ["status", "text"], ["assignee_key", "text"], ["assignee_name", "text"], ["created_at", "timestamptz"], ["started_at", "timestamptz"]], tasks);
    await bulk(tx, "reservations", [["id", "uuid"], ["tenant_id", "uuid"], ["order_line_id", "uuid"], ["inventory_id", "uuid"], ["quantity", "int"], ["picked", "bool"], ["picked_qty", "int"]], reservations);

    // Suppliers, customers and staff, the same records the demo screens use.
    const master: unknown[][] = [];
    for (const [kind, list] of [["supplier", base.suppliers], ["customer", base.customers], ["employee", base.employees]] as const)
      for (const r of list) master.push([tenantId, kind, r.id, r.name, JSON.stringify(r)]);
    await bulk(tx, "master_records", [["tenant_id", "uuid"], ["kind", "text"], ["key", "text"], ["name", "text"], ["data", "jsonb"]], master, "ON CONFLICT DO NOTHING");

    const result = { products: products.length, locations: locs.reduce((n, l) => n + l.length, 0), stockRows: rows.length, ledgerEntries: ledger.length, orders: orders.length, inboundDocs: inboundDocs.length };
    await tx.query("INSERT INTO audit_log(tenant_id, user_id, action, entity, details) VALUES ($1,$2,'seed.big','seed',$3)", [tenantId, adminId, JSON.stringify(result)]);
    return result;
  });
}

if (process.argv[1]?.endsWith("seed-big.ts")) {
  const db = createPool();
  seedBig(db, { slug: process.env.SEED_TENANT, products: Number(process.env.SEED_BIG_PRODUCTS) || undefined, orders: Number(process.env.SEED_BIG_ORDERS) || undefined })
    .then((r) => { console.log(r); return db.end(); })
    .catch((e) => { console.error(e); process.exit(1); });
}
