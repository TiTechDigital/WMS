/**
 * Slotting: put the products that are picked most where walking is shortest.
 *
 * Every location gets a walking cost in metres: the distance from the dock door to the bay (Manhattan, like walking between racks) plus a
 * penalty for shelves above waist height. A product picked `picks` times costs `picks x 2 x cost` metres of walking over the period (there and back).
 * The plan only proposes moves that save at least `minSaving` metres, never touches stock that is held, and moves at most the units that are not reserved.
 * Four kinds of proposal, found in this order, each product and each destination used at most once:
 *   promote / improve  move a product to a free pick face that is closer to the dock than where it is picked now;
 *   swap               two products exchange places when the busier one is farther away;
 *   demote             a slow product gives its pick face up (to reserve) so a busier product can have it.
 * The result is the same for the same data.
 */
export interface SlotLoc { id: string; code: string; kind: "pick" | "reserve"; capacity: number; x: number | null; y: number | null; level: number | null }
export interface SlotStock { productId: string; locationId: string; total: number; reserved: number; held: boolean }
export interface SlotProduct { id: string; sku: string; name: string; picks: number; units: number }
export interface SlotOpts { start: { x: number; y: number }; days: number; aShare?: number; bShare?: number; minSaving?: number; maxMoves?: number; lockedProducts?: Set<string>; takenLocations?: Set<string> }

export type ProposalKind = "promote" | "improve" | "swap" | "demote";
export interface SlotMove { productId: string; sku: string; name: string; abc: string; fromLocationId: string; from: string; toLocationId: string; to: string; quantity: number; fromCost: number; toCost: number }
export interface Proposal { id: string; kind: ProposalKind; savingM: number; reason: string; moves: SlotMove[] }
export interface ClassRow { productId: string; sku: string; name: string; abc: "A" | "B" | "C" | "D"; picks: number; units: number; share: number; locationId: string | null; location: string | null; cost: number | null }
export interface SlotPlan { basis: "floor_plan" | "location_codes"; classes: ClassRow[]; proposals: Proposal[]; currentM: number; savedM: number; proposedM: number; savedPerDay: number }

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const round = (n: number) => Math.round(n * 10) / 10;
const levelPenalty = (l: number | null) => (l !== null && l > 2 ? (l - 2) * 3 : 0);

export function planSlotting(products: SlotProduct[], locs: SlotLoc[], stock: SlotStock[], o: SlotOpts): SlotPlan {
  const aShare = o.aShare ?? 0.8, bShare = o.bShare ?? 0.95, minSaving = o.minSaving ?? 20, maxMoves = o.maxMoves ?? 30;
  const locked = o.lockedProducts ?? new Set<string>();
  // Walking cost per location.
  const placed = locs.filter((l) => l.x !== null && l.y !== null);
  const basis: SlotPlan["basis"] = placed.length >= Math.max(1, locs.length / 2) ? "floor_plan" : "location_codes";
  const cost = new Map<string, number>();
  if (basis === "floor_plan") {
    for (const l of placed) cost.set(l.id, Math.abs(l.x! - o.start.x) + Math.abs(l.y! - o.start.y) + levelPenalty(l.level));
    const far = Math.max(0, ...cost.values()) + 10;
    for (const l of locs) if (!cost.has(l.id)) cost.set(l.id, far);
  } else {
    // No floor plan: the best we can do is assume locations are numbered in walking order, 2 m apart.
    [...locs].sort((a, b) => collator.compare(a.code, b.code)).forEach((l, i) => cost.set(l.id, (i + 1) * 2));
  }
  const loc = new Map(locs.map((l) => [l.id, l]));
  const c = (id: string) => cost.get(id) ?? 0;

  // Stock per product and location (held units never move; reserved units stay).
  const at = new Map<string, Map<string, { total: number; free: number; held: boolean }>>();
  for (const s of stock) {
    if (!loc.has(s.locationId) || s.total <= 0) continue;
    const m = at.get(s.productId) ?? new Map();
    const cur = m.get(s.locationId) ?? { total: 0, free: 0, held: false };
    cur.total += s.total; cur.free += s.held ? 0 : s.total - s.reserved; cur.held = cur.held || s.held;
    m.set(s.locationId, cur); at.set(s.productId, m);
  }
  const occupants = new Map<string, Set<string>>();
  for (const [pid, m] of at) for (const lid of m.keys()) (occupants.get(lid) ?? occupants.set(lid, new Set()).get(lid)!).add(pid);
  /** Where a product is picked from: its fullest pick face, else its fullest reserve location. */
  const primary = (pid: string) => {
    const m = at.get(pid); if (!m) return null;
    const rows = [...m.entries()].map(([lid, v]) => ({ lid, ...v, loc: loc.get(lid)! }));
    const pick = rows.filter((r) => r.loc.kind === "pick").sort((a, b) => b.total - a.total || collator.compare(a.loc.code, b.loc.code));
    const any = rows.sort((a, b) => b.total - a.total || collator.compare(a.loc.code, b.loc.code));
    return (pick[0] ?? any[0]) ?? null;
  };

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
  const prod = new Map(products.map((p) => [p.id, p]));
  const ranked = byPicks.filter((p) => p.picks > 0 && primary(p.id));

  const classes: ClassRow[] = byPicks.filter((p) => at.has(p.id) || p.picks > 0).map((p) => {
    const pr = primary(p.id);
    return { productId: p.id, sku: p.sku, name: p.name, abc: abc.get(p.id)!, picks: p.picks, units: p.units, share: share.get(p.id)!, locationId: pr?.lid ?? null, location: pr?.loc.code ?? null, cost: pr ? round(c(pr.lid)) : null };
  });
  const currentM = ranked.reduce((s, p) => s + p.picks * 2 * c(primary(p.id)!.lid), 0);

  const used = new Set(o.takenLocations ?? []);
  const moved = new Set(locked);
  const out: Proposal[] = [];
  const mv = (pid: string, fromId: string, toId: string, qty: number): SlotMove => ({ productId: pid, sku: prod.get(pid)!.sku, name: prod.get(pid)!.name, abc: abc.get(pid)!, fromLocationId: fromId, from: loc.get(fromId)!.code, toLocationId: toId, to: loc.get(toId)!.code, quantity: qty, fromCost: round(c(fromId)), toCost: round(c(toId)) });
  const push = (kind: ProposalKind, savingM: number, reason: string, moves: SlotMove[]) => out.push({ id: `${kind}|${moves.map((m) => `${m.productId}>${m.toLocationId}`).join("|")}`, kind, savingM: round(savingM), reason, moves });
  const byCost = (a: SlotLoc, b: SlotLoc) => c(a.id) - c(b.id) || collator.compare(a.code, b.code);
  const freeFaces = locs.filter((l) => l.kind === "pick" && !occupants.has(l.id)).sort(byCost);
  const freeReserve = locs.filter((l) => l.kind === "reserve" && !occupants.has(l.id)).sort(byCost);
  const fits = (l: SlotLoc, qty: number) => l.capacity === 0 || qty <= l.capacity;

  // 1. Move into a free pick face that is closer to the dock.
  for (const p of ranked) {
    if (moved.has(p.id)) continue;
    const pr = primary(p.id)!;
    if (pr.free <= 0) continue;
    const dest = freeFaces.find((f) => !used.has(f.id) && c(f.id) < c(pr.lid) && (pr.loc.kind === "reserve" || fits(f, pr.free)));
    if (!dest) continue;
    const qty = pr.loc.kind === "reserve" && dest.capacity > 0 ? Math.min(pr.free, dest.capacity) : pr.free;
    const saving = p.picks * 2 * (c(pr.lid) - c(dest.id));
    if (saving < minSaving) continue;
    const kind: ProposalKind = pr.loc.kind === "reserve" ? "promote" : "improve";
    push(kind, saving, kind === "promote" ? `Picked ${p.picks} times but stored in reserve. A pick face closer to the dock saves walking.` : `Picked ${p.picks} times. This face is ${round(c(dest.id))} m from the dock instead of ${round(c(pr.lid))} m.`, [mv(p.id, pr.lid, dest.id, qty)]);
    used.add(dest.id); moved.add(p.id);
  }
  // 2. Swap a busy product with a slower one that sits closer to the dock.
  const faceHolders = ranked.concat(byPicks.filter((p) => p.picks === 0 && primary(p.id)?.loc.kind === "pick"));
  for (const x of ranked) {
    if (moved.has(x.id) || (abc.get(x.id) !== "A" && abc.get(x.id) !== "B")) continue;
    const px = primary(x.id)!;
    if (px.free !== px.total || used.has(px.lid)) continue;
    let best: { y: SlotProduct; py: NonNullable<ReturnType<typeof primary>>; saving: number } | null = null;
    for (const y of faceHolders) {
      if (y.id === x.id || moved.has(y.id) || y.picks * 2 > x.picks) continue;
      const py = primary(y.id)!;
      if (py.loc.kind !== "pick" || py.free !== py.total || used.has(py.lid) || py.lid === px.lid || occupants.get(py.lid)!.size > 1 || occupants.get(px.lid)!.size > 1) continue;
      if (c(py.lid) >= c(px.lid) || !fits(py.loc, px.total) || !fits(px.loc, py.total)) continue;
      const saving = (x.picks - y.picks) * 2 * (c(px.lid) - c(py.lid));
      if (!best || saving > best.saving || (saving === best.saving && collator.compare(y.sku, best.y.sku) < 0)) best = { y, py, saving };
    }
    if (!best || best.saving < minSaving) continue;
    push("swap", best.saving, `${x.sku} is picked ${x.picks} times and ${best.y.sku} ${best.y.picks}: swapping puts the busier one ${round(c(px.lid) - c(best.py.lid))} m closer.`, [mv(x.id, px.lid, best.py.lid, px.total), mv(best.y.id, best.py.lid, px.lid, best.py.total)]);
    moved.add(x.id); moved.add(best.y.id); used.add(px.lid); used.add(best.py.lid);
  }
  // 3. A slow product gives its pick face up to reserve so a busy product can have it.
  for (const x of ranked) {
    if (moved.has(x.id) || (abc.get(x.id) !== "A" && abc.get(x.id) !== "B")) continue;
    const px = primary(x.id)!;
    if (px.free !== px.total || used.has(px.lid)) continue;
    let best: { y: SlotProduct; py: NonNullable<ReturnType<typeof primary>>; r: SlotLoc; saving: number } | null = null;
    for (const y of faceHolders) {
      if (y.id === x.id || moved.has(y.id) || y.picks * 2 > x.picks) continue;
      const py = primary(y.id)!;
      if (py.loc.kind !== "pick" || py.free !== py.total || used.has(py.lid) || occupants.get(py.lid)!.size > 1 || c(py.lid) >= c(px.lid) || !fits(py.loc, px.total)) continue;
      const r = freeReserve.find((q) => !used.has(q.id) && fits(q, py.total));
      if (!r) continue;
      const saving = x.picks * 2 * (c(px.lid) - c(py.lid)) - y.picks * 2 * Math.max(0, c(r.id) - c(py.lid));
      if (!best || saving > best.saving) best = { y, py, r, saving };
    }
    if (!best || best.saving < minSaving) continue;
    push("demote", best.saving, `${best.y.sku} is picked only ${best.y.picks} times. It goes to reserve so ${x.sku} (${x.picks} picks) can have its pick face.`, [mv(best.y.id, best.py.lid, best.r.id, best.py.total), mv(x.id, px.lid, best.py.lid, px.total)]);
    moved.add(x.id); moved.add(best.y.id); used.add(px.lid); used.add(best.py.lid); used.add(best.r.id);
  }

  out.sort((a, b) => b.savingM - a.savingM || (a.id < b.id ? -1 : 1));
  const proposals: Proposal[] = []; let n = 0;
  for (const p of out) { if (n + p.moves.length > maxMoves) continue; proposals.push(p); n += p.moves.length; }
  const savedM = proposals.reduce((s, p) => s + p.savingM, 0);
  return { basis, classes, proposals, currentM: round(currentM), savedM: round(savedM), proposedM: round(currentM - savedM), savedPerDay: round(savedM / Math.max(1, o.days)) };
}
