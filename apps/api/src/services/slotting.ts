/**
 * Slotting: put what is picked most where walking is shortest, and what is picked together close together.
 *
 * Every location has a walking cost in metres: the distance from the dock door to its bay (Manhattan, like walking between racks) plus a penalty
 * for shelves above waist height. A product picked `picks` times costs `picks x 2 x cost` metres over the period (there and back). Products that
 * are ordered together add a second term: each order that holds both walks between their two locations, so `n x distance` metres.
 *
 * What fits is checked on three limits: units, weight and volume, counting what the other products at that location already take. A location with
 * limits can hold several products; one without limits takes a product only when it is empty.
 * Stock moves in as many units as fit, so a move can be partial and the rest stays where it is. Held units and units reserved for orders stay put.
 * Chilled products only move between cold locations and everything else stays out of them; hazmat and high-value products are never moved
 * (their rules depend on location attributes Stokka does not hold), but they still count towards what a location is carrying.
 *
 * Four kinds of proposal, found in this order, each product and each destination used at most once:
 *   promote / improve  move a product to a free pick face that is better than where it is picked now;
 *   swap               two products exchange places (one transfer group, completed together);
 *   demote             a slow product gives its pick face up (to reserve) so a busier product can have it.
 * The result is the same for the same data.
 */
export interface SlotLoc { id: string; code: string; kind: "pick" | "reserve"; pool?: "ambient" | "cold"; capacity: number; maxKg?: number; maxM3?: number; x: number | null; y: number | null; level: number | null }
export interface SlotStock { productId: string; locationId: string; total: number; reserved: number; held: boolean }
export interface SlotProduct { id: string; sku: string; name: string; picks: number; units: number; weightKg?: number; volM3?: number; storage?: string }
export interface Affinity { a: string; b: string; n: number }
export interface SlotOpts { start: { x: number; y: number }; days: number; aShare?: number; bShare?: number; minSaving?: number; maxMoves?: number; affinityWeight?: number; lockedProducts?: Set<string>; takenLocations?: Set<string>; affinity?: Affinity[] }

export type ProposalKind = "promote" | "improve" | "swap" | "demote";
export interface SlotMove { productId: string; sku: string; name: string; abc: string; fromLocationId: string; from: string; toLocationId: string; to: string; quantity: number; leftBehind: number; fromCost: number; toCost: number }
export interface Proposal { id: string; kind: ProposalKind; savingM: number; reason: string; moves: SlotMove[] }
export interface ClassRow { productId: string; sku: string; name: string; abc: "A" | "B" | "C" | "D"; picks: number; units: number; share: number; locationId: string | null; location: string | null; cost: number | null }
export interface PairRow { a: string; b: string; skuA: string; skuB: string; orders: number; nowM: number | null; afterM: number | null }
export interface SlotPlan { basis: "floor_plan" | "location_codes"; classes: ClassRow[]; proposals: Proposal[]; pairs: PairRow[]; currentM: number; savedM: number; proposedM: number; savedPerDay: number }

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const round = (n: number) => Math.round(n * 10) / 10;
const levelPenalty = (l: number | null) => (l !== null && l > 2 ? (l - 2) * 3 : 0);
const NEVER_MOVED = new Set(["hazmat", "high-value"]);
const poolOf = (p: SlotProduct): "ambient" | "cold" => (p.storage === "chilled" ? "cold" : "ambient");
interface Load { units: number; kg: number; m3: number }

export function planSlotting(products: SlotProduct[], locs: SlotLoc[], stock: SlotStock[], o: SlotOpts): SlotPlan {
  const aShare = o.aShare ?? 0.8, bShare = o.bShare ?? 0.95, minSaving = o.minSaving ?? 20, maxMoves = o.maxMoves ?? 30, aw = o.affinityWeight ?? 1;
  const locked = new Set(o.lockedProducts ?? []);
  for (const p of products) if (NEVER_MOVED.has(p.storage ?? "")) locked.add(p.id);
  const prod = new Map(products.map((p) => [p.id, p]));
  const pool = (l: SlotLoc) => l.pool ?? "ambient";

  // Walking cost per location.
  const placed = locs.filter((l) => l.x !== null && l.y !== null);
  const basis: SlotPlan["basis"] = placed.length >= Math.max(1, locs.length / 2) ? "floor_plan" : "location_codes";
  const cost = new Map<string, number>();
  if (basis === "floor_plan") {
    for (const l of placed) cost.set(l.id, Math.abs(l.x! - o.start.x) + Math.abs(l.y! - o.start.y) + levelPenalty(l.level));
    const far = Math.max(0, ...cost.values()) + 10;
    for (const l of locs) if (!cost.has(l.id)) cost.set(l.id, far);
  } else {
    // No floor plan: assume locations are numbered in walking order, 2 m apart.
    [...locs].sort((a, b) => collator.compare(a.code, b.code)).forEach((l, i) => cost.set(l.id, (i + 1) * 2));
  }
  const loc = new Map(locs.map((l) => [l.id, l]));
  const c = (id: string) => cost.get(id) ?? 0;
  /** Distance between two locations (for products picked together). */
  const dist = (a: string, b: string) => {
    if (a === b) return 0;
    const la = loc.get(a)!, lb = loc.get(b)!;
    return basis === "floor_plan" && la.x !== null && lb.x !== null ? Math.abs(la.x - lb.x!) + Math.abs(la.y! - lb.y!) : Math.abs(c(a) - c(b));
  };

  // Stock per product and location, and what each location carries now.
  const at = new Map<string, Map<string, { total: number; free: number }>>();
  const load = new Map<string, Load>();
  const addLoad = (id: string, d: Load) => { const l = load.get(id) ?? { units: 0, kg: 0, m3: 0 }; l.units += d.units; l.kg += d.kg; l.m3 += d.m3; load.set(id, l); };
  for (const s of stock) {
    if (!loc.has(s.locationId) || s.total <= 0) continue;
    const m = at.get(s.productId) ?? new Map(), cur = m.get(s.locationId) ?? { total: 0, free: 0 };
    cur.total += s.total; cur.free += s.held ? 0 : s.total - s.reserved;
    m.set(s.locationId, cur); at.set(s.productId, m);
    const p = prod.get(s.productId);
    addLoad(s.locationId, { units: s.total, kg: s.total * (p?.weightKg ?? 0), m3: s.total * (p?.volM3 ?? 0) });
  }
  const occupied = new Set<string>();
  for (const m of at.values()) for (const [lid, v] of m) if (v.total > 0) occupied.add(lid);
  /** How many units of a product still fit in a location (units, weight and volume), once `out` units have left it. */
  const room = (l: SlotLoc, p: SlotProduct, out?: { units: number; kg: number; m3: number }): number => {
    const ld = load.get(l.id) ?? { units: 0, kg: 0, m3: 0 };
    let max = Infinity;
    if (l.capacity > 0) max = Math.min(max, l.capacity - (ld.units - (out?.units ?? 0)));
    if ((l.maxKg ?? 0) > 0 && (p.weightKg ?? 0) > 0) max = Math.min(max, Math.floor((l.maxKg! - (ld.kg - (out?.kg ?? 0))) / p.weightKg!));
    if ((l.maxM3 ?? 0) > 0 && (p.volM3 ?? 0) > 0) max = Math.min(max, Math.floor((l.maxM3! - (ld.m3 - (out?.m3 ?? 0))) / p.volM3!));
    return Math.max(0, Number.isFinite(max) ? Math.floor(max) : Number.MAX_SAFE_INTEGER);
  };
  const leaving = (p: SlotProduct, q: number) => ({ units: q, kg: q * (p.weightKg ?? 0), m3: q * (p.volM3 ?? 0) });
  const commit = (p: SlotProduct, from: string, to: string, q: number) => { const d = leaving(p, q); addLoad(from, { units: -d.units, kg: -d.kg, m3: -d.m3 }); addLoad(to, d); };

  /** Where a product is picked from: its fullest pick face, else its fullest location. */
  const primary = (pid: string) => {
    const m = at.get(pid); if (!m) return null;
    const rows = [...m.entries()].map(([lid, v]) => ({ lid, ...v, loc: loc.get(lid)! }));
    const pick = rows.filter((r) => r.loc.kind === "pick").sort((a, b) => b.total - a.total || collator.compare(a.loc.code, b.loc.code));
    const any = rows.sort((a, b) => b.total - a.total || collator.compare(a.loc.code, b.loc.code));
    return pick[0] ?? any[0] ?? null;
  };
  const pos = new Map<string, string>();
  for (const p of products) { const pr = primary(p.id); if (pr) pos.set(p.id, pr.lid); }

  // Products ordered together.
  const adj = new Map<string, { other: string; n: number }[]>();
  for (const a of o.affinity ?? []) {
    if (!prod.has(a.a) || !prod.has(a.b) || a.n <= 0) continue;
    (adj.get(a.a) ?? adj.set(a.a, []).get(a.a)!).push({ other: a.b, n: a.n });
    (adj.get(a.b) ?? adj.set(a.b, []).get(a.b)!).push({ other: a.a, n: a.n });
  }
  for (const [k, v] of adj) adj.set(k, v.sort((x, y) => y.n - x.n || (x.other < y.other ? -1 : 1)).slice(0, 12));
  /** Walking between a product and the ones it is ordered with, if it stood at `at`. `skip` is left out (it moves too). */
  const aff = (pid: string, at_: string, skip?: string) => (adj.get(pid) ?? []).reduce((s, e) => (e.other === skip || !pos.has(e.other) ? s : s + e.n * dist(at_, pos.get(e.other)!)), 0);

  // ABC by share of pick lines.
  const byPicks = [...products].sort((a, b) => b.picks - a.picks || b.units - a.units || collator.compare(a.sku, b.sku));
  const totalPicks = byPicks.reduce((s, p) => s + p.picks, 0);
  const abc = new Map<string, "A" | "B" | "C" | "D">(), share = new Map<string, number>();
  let run = 0;
  for (const p of byPicks) {
    if (p.picks <= 0) { abc.set(p.id, "D"); share.set(p.id, 0); continue; }
    const before = run / totalPicks; run += p.picks;
    abc.set(p.id, before < aShare ? "A" : before < bShare ? "B" : "C"); share.set(p.id, p.picks / totalPicks);
  }
  const ranked = byPicks.filter((p) => p.picks > 0 && primary(p.id));
  const classes: ClassRow[] = byPicks.filter((p) => at.has(p.id) || p.picks > 0).map((p) => {
    const pr = primary(p.id);
    return { productId: p.id, sku: p.sku, name: p.name, abc: abc.get(p.id)!, picks: round(p.picks), units: p.units, share: share.get(p.id)!, locationId: pr?.lid ?? null, location: pr?.loc.code ?? null, cost: pr ? round(c(pr.lid)) : null };
  });
  const pairsNow = (o.affinity ?? []).filter((a) => pos.has(a.a) && pos.has(a.b));
  const currentM = ranked.reduce((s, p) => s + p.picks * 2 * c(primary(p.id)!.lid), 0) + aw * pairsNow.reduce((s, a) => s + a.n * dist(pos.get(a.a)!, pos.get(a.b)!), 0);
  const before = new Map(pos);

  const used = new Set(o.takenLocations ?? []);
  const moved = new Set(locked);
  const out: Proposal[] = [];
  const mv = (pid: string, fromId: string, toId: string, qty: number): SlotMove => {
    const left = (at.get(pid)?.get(fromId)?.total ?? qty) - qty;
    return { productId: pid, sku: prod.get(pid)!.sku, name: prod.get(pid)!.name, abc: abc.get(pid)!, fromLocationId: fromId, from: loc.get(fromId)!.code, toLocationId: toId, to: loc.get(toId)!.code, quantity: qty, leftBehind: left, fromCost: round(c(fromId)), toCost: round(c(toId)) };
  };
  const push = (kind: ProposalKind, savingM: number, reason: string, moves: SlotMove[]) => out.push({ id: `${kind}|${moves.map((m) => `${m.productId}>${m.toLocationId}:${m.quantity}`).join("|")}`, kind, savingM: round(savingM), reason, moves });
  const byCost = (a: SlotLoc, b: SlotLoc) => c(a.id) - c(b.id) || collator.compare(a.code, b.code);
  // A location can take more products when it has limits to keep it from overfilling; without limits it is one product per location.
  const hasLimit = (l: SlotLoc) => l.capacity > 0 || (l.maxKg ?? 0) > 0 || (l.maxM3 ?? 0) > 0;
  const open = (l: SlotLoc) => !occupied.has(l.id) || hasLimit(l);
  const freeFaces = locs.filter((l) => l.kind === "pick" && open(l)).sort(byCost);
  const freeReserve = locs.filter((l) => l.kind === "reserve" && open(l)).sort(byCost);
  /** Part of a product's picks that follow the units that move. */
  const frac = (q: number, total: number) => (total > 0 ? Math.min(1, q / total) : 1);
  const settle = (p: SlotProduct, to: string, q: number, total: number) => { if (q * 2 >= total) pos.set(p.id, to); };
  const left = (q: number, total: number) => (q < total ? ` ${total - q} units stay behind (held, reserved or no room).` : "");

  // 1. Move into a free pick face that is better than where the product is picked now.
  for (const x of ranked.slice(0, 600)) {
    if (moved.has(x.id)) continue;
    const pr = primary(x.id)!;
    if (pr.free <= 0) continue;
    const near = new Set(freeFaces.filter((f) => pool(f) === poolOf(x)).slice(0, 60).map((f) => f.id));
    for (const e of (adj.get(x.id) ?? []).slice(0, 3)) { const at_ = pos.get(e.other); if (at_) for (const f of freeFaces.filter((f) => pool(f) === poolOf(x)).sort((a, b) => dist(a.id, at_) - dist(b.id, at_) || byCost(a, b)).slice(0, 30)) near.add(f.id); }
    let best: { f: SlotLoc; q: number; saving: number } | null = null;
    for (const f of freeFaces) {
      if (!near.has(f.id) || used.has(f.id) || f.id === pr.lid) continue;
      const q = Math.min(pr.free, room(f, x));
      if (q <= 0) continue;
      const saving = frac(q, pr.total) * (x.picks * 2 * (c(pr.lid) - c(f.id)) + aw * (aff(x.id, pr.lid) - aff(x.id, f.id)));
      if (!best || saving > best.saving || (saving === best.saving && collator.compare(f.code, best.f.code) < 0)) best = { f, q, saving };
    }
    if (!best || best.saving < minSaving) continue;
    const kind: ProposalKind = pr.loc.kind === "reserve" ? "promote" : "improve";
    const why = kind === "promote" ? `Picked ${round(x.picks)} times but stored in reserve. A pick face closer to the dock saves walking.` : `Picked ${round(x.picks)} times. This face is ${round(c(best.f.id))} m from the dock instead of ${round(c(pr.lid))} m.`;
    push(kind, best.saving, why + left(best.q, pr.total), [mv(x.id, pr.lid, best.f.id, best.q)]);
    commit(x, pr.lid, best.f.id, best.q); settle(x, best.f.id, best.q, pr.total);
    used.add(best.f.id); moved.add(x.id);
  }
  // 2. Swap two products: the busier one goes to the better place.
  const holders = byPicks.filter((p) => primary(p.id) && !locked.has(p.id));
  for (const x of ranked.filter((p) => abc.get(p.id) === "A" || abc.get(p.id) === "B").slice(0, 300)) {
    if (moved.has(x.id)) continue;
    const px = primary(x.id)!;
    if (px.free <= 0 || used.has(px.lid)) continue;
    let best: { y: SlotProduct; py: NonNullable<ReturnType<typeof primary>>; qx: number; qy: number; saving: number } | null = null;
    for (const y of holders) {
      if (y.id === x.id || moved.has(y.id) || y.picks >= x.picks) continue;
      const py = primary(y.id)!;
      if (py.free <= 0 || used.has(py.lid) || py.lid === px.lid || c(py.lid) >= c(px.lid) || pool(px.loc) !== poolOf(y) || pool(py.loc) !== poolOf(x)) continue;
      let qx = px.free, qy = py.free;
      for (let i = 0; i < 2; i++) { qy = Math.min(py.free, room(px.loc, y, leaving(x, qx))); qx = Math.min(px.free, room(py.loc, x, leaving(y, qy))); }
      if (qx <= 0 || qy <= 0) continue;
      const sx = frac(qx, px.total) * (x.picks * 2 * (c(px.lid) - c(py.lid)) + aw * (aff(x.id, px.lid, y.id) - aff(x.id, py.lid, y.id)));
      const sy = frac(qy, py.total) * (y.picks * 2 * (c(py.lid) - c(px.lid)) + aw * (aff(y.id, py.lid, x.id) - aff(y.id, px.lid, x.id)));
      const saving = sx + sy;
      if (!best || saving > best.saving || (saving === best.saving && collator.compare(y.sku, best.y.sku) < 0)) best = { y, py, qx, qy, saving };
    }
    if (!best || best.saving < minSaving) continue;
    push("swap", best.saving, `${x.sku} is picked ${round(x.picks)} times and ${best.y.sku} ${round(best.y.picks)}: swapping puts the busier one ${round(c(px.lid) - c(best.py.lid))} m closer.${left(best.qx, px.total)}${left(best.qy, best.py.total)}`, [mv(x.id, px.lid, best.py.lid, best.qx), mv(best.y.id, best.py.lid, px.lid, best.qy)]);
    commit(x, px.lid, best.py.lid, best.qx); commit(best.y, best.py.lid, px.lid, best.qy);
    settle(x, best.py.lid, best.qx, px.total); settle(best.y, px.lid, best.qy, best.py.total);
    moved.add(x.id); moved.add(best.y.id); used.add(px.lid); used.add(best.py.lid);
  }
  // 3. A slow product gives its pick face up to reserve so a busy product can have it.
  for (const x of ranked.filter((p) => abc.get(p.id) === "A" || abc.get(p.id) === "B").slice(0, 300)) {
    if (moved.has(x.id)) continue;
    const px = primary(x.id)!;
    if (px.free <= 0 || used.has(px.lid)) continue;
    let best: { y: SlotProduct; py: NonNullable<ReturnType<typeof primary>>; r: SlotLoc; qy: number; qx: number; saving: number } | null = null;
    for (const y of holders) {
      if (y.id === x.id || moved.has(y.id) || y.picks >= x.picks) continue;
      const py = primary(y.id)!;
      if (py.loc.kind !== "pick" || py.free <= 0 || used.has(py.lid) || c(py.lid) >= c(px.lid) || pool(py.loc) !== poolOf(x)) continue;
      const r = freeReserve.find((q) => !used.has(q.id) && pool(q) === poolOf(y) && room(q, y) > 0);
      if (!r) continue;
      const qy = Math.min(py.free, room(r, y)), qx = Math.min(px.free, room(py.loc, x, leaving(y, qy)));
      if (qx <= 0) continue;
      const saving = frac(qx, px.total) * (x.picks * 2 * (c(px.lid) - c(py.lid)) + aw * (aff(x.id, px.lid) - aff(x.id, py.lid))) - frac(qy, py.total) * y.picks * 2 * Math.max(0, c(r.id) - c(py.lid));
      if (!best || saving > best.saving) best = { y, py, r, qy, qx, saving };
    }
    if (!best || best.saving < minSaving) continue;
    push("demote", best.saving, `${best.y.sku} is picked only ${round(best.y.picks)} times. It goes to reserve so ${x.sku} (${round(x.picks)} picks) can have its pick face.${left(best.qy, best.py.total)}${left(best.qx, px.total)}`, [mv(best.y.id, best.py.lid, best.r.id, best.qy), mv(x.id, px.lid, best.py.lid, best.qx)]);
    commit(best.y, best.py.lid, best.r.id, best.qy); commit(x, px.lid, best.py.lid, best.qx);
    settle(best.y, best.r.id, best.qy, best.py.total); settle(x, best.py.lid, best.qx, px.total);
    moved.add(x.id); moved.add(best.y.id); used.add(px.lid); used.add(best.py.lid); used.add(best.r.id);
  }

  out.sort((a, b) => b.savingM - a.savingM || (a.id < b.id ? -1 : 1));
  const proposals: Proposal[] = []; let n = 0;
  for (const p of out) { if (n + p.moves.length > maxMoves) continue; proposals.push(p); n += p.moves.length; }
  const savedM = proposals.reduce((s, p) => s + p.savingM, 0);
  const pairs: PairRow[] = [...(o.affinity ?? [])].filter((a) => prod.has(a.a) && prod.has(a.b)).sort((x, y) => y.n - x.n).slice(0, 15).map((a) => ({
    a: a.a, b: a.b, skuA: prod.get(a.a)!.sku, skuB: prod.get(a.b)!.sku, orders: a.n,
    nowM: before.has(a.a) && before.has(a.b) ? round(dist(before.get(a.a)!, before.get(a.b)!)) : null,
    afterM: pos.has(a.a) && pos.has(a.b) ? round(dist(pos.get(a.a)!, pos.get(a.b)!)) : null,
  }));
  return { basis, classes, proposals, pairs, currentM: round(currentM), savedM: round(savedM), proposedM: round(currentM - savedM), savedPerDay: round(savedM / Math.max(1, o.days)) };
}
