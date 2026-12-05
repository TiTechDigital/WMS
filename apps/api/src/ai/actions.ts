import { createHash, randomBytes } from "node:crypto";
import { withTx, type Db, type Tx } from "../db.js";
import { audit } from "../audit.js";
import { conflict, forbidden, HttpError, notFound } from "../errors.js";
import { createTransfer } from "../services/transfers.js";
import { can, requiredRole, type Permission } from "@/lib/domain/permissions";
import type { AuthUser } from "../auth/sessions.js";
import { ToolError, type ToolContext } from "./tools/registry.js";

export const PROPOSAL_TTL_MS = 30 * 60_000;
/** How long a request may wait for an Admin before it lapses (the numbers it was based on get stale). */
export const APPROVAL_TTL_MS = 24 * 3600_000;
export type ActionKind = "transfer" | "replenishment" | "purchase_draft";
const PERMISSION: Record<ActionKind, Permission> = { transfer: "transfer.create", replenishment: "transfer.create", purchase_draft: "plan.release" };

interface Line { productId: string; sku: string; name: string; quantity: number }
export type Payload =
  | { kind: "transfer" | "replenishment"; siteId: string; fromLocationId: string; toLocationId: string; fromCode: string; toCode: string; reason: string; lines: Line[] }
  | { kind: "purchase_draft"; siteId: string; supplier: string; note: string; lines: Line[] };

/** The same payload always hashes the same, whatever order its keys were written in. */
const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join(",")}]` : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v));
export const hashPayload = (p: unknown) => createHash("sha256").update(canon(p)).digest("hex");

async function resolveLines(ctx: ToolContext, items: { sku: string; quantity: number }[]): Promise<Line[]> {
  const seen = new Set<string>();
  const out: Line[] = [];
  for (const it of items) {
    const key = it.sku.toLowerCase();
    if (seen.has(key)) throw new ToolError(`SKU ${it.sku} appears twice. Combine the quantities into one line.`);
    seen.add(key);
    const p = (await ctx.db.query("SELECT id, sku, name FROM products WHERE tenant_id = $1 AND lower(sku) = lower($2)", [ctx.user.tenantId, it.sku])).rows[0];
    if (!p) throw new ToolError(`No product with SKU "${it.sku}" exists.`);
    out.push({ productId: p.id, sku: p.sku, name: p.name, quantity: it.quantity });
  }
  return out;
}

function oneSite(ctx: ToolContext, site?: string) {
  const list = site ? ctx.sites.filter((s) => s.code.toLowerCase() === site.toLowerCase() || s.name.toLowerCase() === site.toLowerCase()) : ctx.sites;
  if (list.length === 1) return list[0];
  throw new ToolError(list.length ? `Several warehouses are possible (${list.map((s) => s.code).join(", ")}). Ask which one.` : `Unknown warehouse "${site}".`);
}

async function stockAt(db: Db | Tx, tenantId: string, siteId: string, locationId: string, productId: string) {
  const r = (await db.query("SELECT COALESCE(sum(total - reserved) FILTER (WHERE hold IS NULL),0)::int AS free, COALESCE(sum(total),0)::int AS total FROM inventory WHERE tenant_id = $1 AND site_id = $2 AND location_id = $3 AND product_id = $4", [tenantId, siteId, locationId, productId])).rows[0];
  return r as { free: number; total: number };
}

async function store(ctx: ToolContext, kind: ActionKind, siteId: string, payload: Payload, summary: string, preview: unknown) {
  const id = (await ctx.db.query(
    "INSERT INTO ai_actions(tenant_id, user_id, site_id, conversation_id, kind, summary, payload, preview, payload_hash) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
    [ctx.user.tenantId, ctx.user.id, siteId, ctx.conversationId, kind, summary, JSON.stringify(payload), JSON.stringify(preview), hashPayload(payload)])).rows[0].id as string;
  await audit(ctx.db, { tenantId: ctx.user.tenantId, userId: ctx.user.id, action: "ai.action.proposed", entity: kind, details: { actionId: id, summary } });
  return id;
}

/** Builds and stores a proposal. Nothing in the warehouse changes here: a person has to confirm it. */
export async function proposeTransfer(ctx: ToolContext, kind: "transfer" | "replenishment", a: { site?: string; fromLocation: string; toLocation: string; items: { sku: string; quantity: number }[]; reason?: string }) {
  const site = oneSite(ctx, a.site);
  const locs = (await ctx.db.query("SELECT id, code, status FROM locations WHERE tenant_id = $1 AND site_id = $2 AND lower(code) = ANY($3::text[])", [ctx.user.tenantId, site.id, [a.fromLocation.toLowerCase(), a.toLocation.toLowerCase()]])).rows;
  const from = locs.find((l) => l.code.toLowerCase() === a.fromLocation.toLowerCase()), to = locs.find((l) => l.code.toLowerCase() === a.toLocation.toLowerCase());
  if (!from) throw new ToolError(`Location "${a.fromLocation}" does not exist in ${site.code}.`);
  if (!to) throw new ToolError(`Location "${a.toLocation}" does not exist in ${site.code}.`);
  if (from.id === to.id) throw new ToolError("The source and the destination are the same location.");
  if (to.status !== "active") throw new ToolError(`Destination ${to.code} is ${to.status}, so stock cannot be moved there.`);
  const lines = await resolveLines(ctx, a.items);
  const preview = [];
  for (const l of lines) {
    const src = await stockAt(ctx.db, ctx.user.tenantId, site.id, from.id, l.productId), dst = await stockAt(ctx.db, ctx.user.tenantId, site.id, to.id, l.productId);
    if (src.free < l.quantity) throw new ToolError(`Only ${src.free} unit${src.free === 1 ? "" : "s"} of ${l.sku} are free at ${from.code} (asked for ${l.quantity}).`);
    preview.push({ sku: l.sku, quantity: l.quantity, source: { location: from.code, before: src.total, after: src.total - l.quantity }, destination: { location: to.code, before: dst.total, after: dst.total + l.quantity } });
  }
  const payload: Payload = { kind, siteId: site.id, fromLocationId: from.id, toLocationId: to.id, fromCode: from.code, toCode: to.code, reason: (a.reason ?? "").slice(0, 200), lines };
  const summary = `${kind === "replenishment" ? "Replenishment" : "Transfer"} request in ${site.code}: ${lines.map((l) => `${l.quantity} × ${l.sku}`).join(", ")} from ${from.code} to ${to.code}`;
  const id = await store(ctx, kind, site.id, payload, summary, { site: site.code, effect: "Creates a transfer request in status 'requested'. Stock only moves when the request is completed on the Transfers screen.", lines: preview });
  return { id, summary, kind };
}

export async function proposePurchaseDraft(ctx: ToolContext, a: { site?: string; supplier?: string; note?: string; items: { sku: string; quantity: number }[] }) {
  const site = oneSite(ctx, a.site);
  const lines = await resolveLines(ctx, a.items);
  const payload: Payload = { kind: "purchase_draft", siteId: site.id, supplier: (a.supplier ?? "").slice(0, 120), note: (a.note ?? "").slice(0, 300), lines };
  const summary = `Draft purchase order for ${site.code}${payload.supplier ? ` to ${payload.supplier}` : ""}: ${lines.map((l) => `${l.quantity} × ${l.sku}`).join(", ")}`;
  const id = await store(ctx, "purchase_draft", site.id, payload, summary, { site: site.code, effect: "Saves a draft purchase order for review. Nothing is sent to a supplier and no stock changes.", supplier: payload.supplier || "(not set)", lines: lines.map((l) => ({ sku: l.sku, name: l.name, quantity: l.quantity })) });
  return { id, summary, kind: "purchase_draft" as const };
}

const shortCode = () => randomBytes(3).toString("hex").toUpperCase();

type ActionRow = { id: string; tenant_id: string; user_id: string; site_id: string; kind: ActionKind; summary: string; payload: Payload; payload_hash: string; status: string; created_at: string; submitted_at: string | null };

async function loadAction(db: Db, tenantId: string, id: string, userId?: string): Promise<ActionRow> {
  const a = (userId
    ? await db.query("SELECT * FROM ai_actions WHERE id = $1 AND tenant_id = $2 AND user_id = $3", [id, tenantId, userId])
    : await db.query("SELECT * FROM ai_actions WHERE id = $1 AND tenant_id = $2", [id, tenantId])).rows[0];
  if (!a) throw notFound("Proposal");
  return a;
}

async function expire(db: Db, a: ActionRow, from: string, who: AuthUser) {
  await db.query("UPDATE ai_actions SET status = 'cancelled', error = 'expired', decided_at = now() WHERE id = $1 AND status = $2", [a.id, from]);
  await audit(db, { tenantId: who.tenantId, userId: who.id, action: "ai.action.cancelled", entity: a.kind, details: { actionId: a.id, reason: "expired" } });
  throw new HttpError(410, "expired", "This proposal has expired. Ask for it again so the numbers are checked against current stock.");
}

async function checkIntact(db: Db, a: ActionRow, from: string, who: AuthUser) {
  if (hashPayload(a.payload) === a.payload_hash) return;
  await db.query("UPDATE ai_actions SET status = 'failed', error = 'payload changed', decided_at = now() WHERE id = $1 AND status = $2", [a.id, from]);
  await audit(db, { tenantId: who.tenantId, userId: who.id, action: "ai.action.rejected", entity: a.kind, details: { actionId: a.id, reason: "payload changed after it was shown" } });
  throw conflict("tampered", "This proposal no longer matches what was shown. Nothing was done.");
}

/** The person the change is for, as they are right now (role, sites, still active): an approval never lends them more than they have. */
async function currentUser(db: Db, tenantId: string, userId: string): Promise<AuthUser | null> {
  const { rows } = await db.query(
    `SELECT u.id, u.tenant_id, u.email, u.name, u.role, u.extra_modules, u.hidden_modules, u.portal_customer, COALESCE(array_agg(us.site_id) FILTER (WHERE us.site_id IS NOT NULL), '{}') AS site_ids
       FROM users u LEFT JOIN user_sites us ON us.user_id = u.id WHERE u.id = $1 AND u.tenant_id = $2 AND u.active GROUP BY u.id`, [userId, tenantId]);
  const r = rows[0];
  if (r?.portal_customer) return null; // a customer-portal login never acts on the company's stock
  return r ? { id: r.id, tenantId: r.tenant_id, email: r.email, name: r.name, role: r.role, siteIds: r.site_ids, extraModules: r.extra_modules ?? [], hiddenModules: r.hidden_modules ?? [], portalCustomer: null, sessionId: "", deviceId: null, mfaEnabled: false, mfaVerifiedAt: null, mfaRequiredForAdmins: false } : null;
}

/** Runs the change through the same business logic as the screens, checks the result and records it. `actor` is who it is made for; `approver` is who allowed it (the same person when an Admin asked). */
async function execute(db: Db, a: ActionRow, from: "proposed" | "pending_approval", actor: AuthUser, approver: AuthUser) {
  const id = a.id;
  const p = a.payload;
  try {
    return await withTx(db, async (tx) => {
      const claimed = await tx.query("UPDATE ai_actions SET status = 'executed', decided_at = now(), decided_by = $3 WHERE id = $1 AND status = $2 RETURNING id", [id, from, approver.id]);
      if (!claimed.rowCount) throw conflict("already_executed", "This change was already made or decided.");
      let result: Record<string, unknown>;
      if (p.kind === "purchase_draft") {
        let number = "", draftId = "";
        for (let i = 0; i < 5 && !draftId; i++) {
          number = `PO-DRAFT-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${shortCode()}`;
          const r = await tx.query("INSERT INTO purchase_drafts(tenant_id, site_id, number, supplier, note, lines, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (tenant_id, number) DO NOTHING RETURNING id", [actor.tenantId, p.siteId, number, p.supplier, p.note, JSON.stringify(p.lines.map((l) => ({ sku: l.sku, name: l.name, quantity: l.quantity }))), actor.id]);
          draftId = r.rows[0]?.id ?? "";
        }
        if (!draftId) throw conflict("duplicate_number", "Could not allocate a draft number. Try again.");
        const check = (await tx.query("SELECT jsonb_array_length(lines) AS n FROM purchase_drafts WHERE id = $1 AND tenant_id = $2", [draftId, actor.tenantId])).rows[0];
        if (!check || check.n !== p.lines.length) throw new HttpError(500, "verify_failed", "The draft could not be verified, so nothing was saved.");
        result = { kind: "purchase_draft", number, lines: p.lines.length };
      } else {
        // Stock must still be there: a proposal is only as good as the moment it was made.
        for (const l of p.lines) {
          const s = await stockAt(tx, actor.tenantId, p.siteId, p.fromLocationId, l.productId);
          if (s.free < l.quantity) throw conflict("stock_changed", `Only ${s.free} of ${l.sku} are free at ${p.fromCode} now. Ask for a new proposal.`);
        }
        let number = "";
        for (let i = 0; i < 5; i++) {
          number = `TR-AI-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${shortCode()}`;
          if (!(await tx.query("SELECT 1 FROM transfer_orders WHERE tenant_id = $1 AND number = $2", [actor.tenantId, number])).rowCount) break;
        }
        const tid = await createTransfer(tx, actor, p.siteId, { number, type: p.kind === "transfer" ? "internal" : "replenishment", fromLocationId: p.fromLocationId, toLocationId: p.toLocationId, reason: p.reason || "Requested through Stokka AI", lines: p.lines.map((l) => ({ productId: l.productId, quantity: l.quantity })) });
        const check = (await tx.query("SELECT t.status, (SELECT count(*)::int FROM transfer_lines x WHERE x.transfer_id = t.id) AS n, (SELECT COALESCE(sum(quantity),0)::int FROM transfer_lines x WHERE x.transfer_id = t.id) AS units FROM transfer_orders t WHERE t.id = $1 AND t.tenant_id = $2", [tid, actor.tenantId])).rows[0];
        if (!check || check.status !== "requested" || check.n !== p.lines.length || check.units !== p.lines.reduce((n, l) => n + l.quantity, 0)) throw new HttpError(500, "verify_failed", "The request could not be verified, so nothing was saved.");
        result = { kind: p.kind, number, transferId: tid, lines: p.lines.length };
      }
      await tx.query("UPDATE ai_actions SET result = $2 WHERE id = $1", [id, JSON.stringify(result)]);
      await audit(tx, { tenantId: actor.tenantId, userId: approver.id, action: "ai.action.executed", entity: a.kind, details: { actionId: id, summary: a.summary, result, requestedBy: actor.id, approvedBy: approver.id } });
      return { ok: true, status: "executed" as const, result };
    });
  } catch (e) {
    // The transaction rolled back, so the row is as it was. A second attempt that lost the race touches nothing.
    if (e instanceof HttpError && e.code === "already_executed") throw e;
    const msg = e instanceof HttpError ? e.message : "The change could not be made.";
    await db.query("UPDATE ai_actions SET status = 'failed', error = $3, decided_at = now(), decided_by = $4 WHERE id = $1 AND status = $2", [id, from, msg, approver.id]);
    await audit(db, { tenantId: actor.tenantId, userId: approver.id, action: "ai.action.failed", entity: a.kind, details: { actionId: id, error: msg } });
    throw e;
  }
}

/**
 * The person who asked presses the button. An Admin's own request is made straight away; anyone else's is sent to the Admins and waits.
 * Either way it is checked again here: role, warehouse, age, and that it is exactly what was shown.
 */
export async function confirmAction(db: Db, user: AuthUser, id: string) {
  const a = await loadAction(db, user.tenantId, id, user.id);
  if (a.status === "executed") throw conflict("already_executed", "This change was already made.");
  if (a.status === "pending_approval") throw conflict("awaiting_approval", "This is already waiting for an Admin's approval.");
  if (a.status !== "proposed") throw conflict("not_pending", `This proposal is ${a.status}.`);
  if (Date.now() - new Date(a.created_at).getTime() > PROPOSAL_TTL_MS) await expire(db, a, "proposed", user);
  await checkIntact(db, a, "proposed", user);
  const perm = PERMISSION[a.kind];
  if (!can(user.role, perm)) throw forbidden(`This needs the ${requiredRole(perm)} role or higher.`);
  if (!user.siteIds.includes(a.site_id)) throw notFound("Proposal");
  if (user.role === "Admin") return execute(db, a, "proposed", user, user);
  const r = await db.query("UPDATE ai_actions SET status = 'pending_approval', submitted_at = now() WHERE id = $1 AND status = 'proposed' RETURNING id", [id]);
  if (!r.rowCount) throw conflict("not_pending", "This proposal was already handled.");
  await audit(db, { tenantId: user.tenantId, userId: user.id, action: "ai.action.submitted", entity: a.kind, details: { actionId: id, summary: a.summary } });
  return { ok: true, status: "pending_approval" as const };
}

/** The requests waiting for an Admin, oldest first. */
export async function listApprovals(db: Db, admin: AuthUser) {
  if (admin.role !== "Admin") throw forbidden("Only an Admin can approve changes.");
  const rows = (await db.query(
    `SELECT a.id, a.kind, a.summary, a.preview, a.status, a.submitted_at AS "submittedAt", u.name AS "requestedBy", s.code AS site
       FROM ai_actions a JOIN users u ON u.id = a.user_id LEFT JOIN sites s ON s.id = a.site_id
      WHERE a.tenant_id = $1 AND a.status = 'pending_approval' ORDER BY a.submitted_at LIMIT 100`, [admin.tenantId])).rows;
  return { approvals: rows };
}

/** An Admin allows it. It is made on behalf of the person who asked, with that person's current rights, and the audit log names both. */
export async function approveAction(db: Db, admin: AuthUser, id: string) {
  if (admin.role !== "Admin") throw forbidden("Only an Admin can approve changes.");
  const a = await loadAction(db, admin.tenantId, id);
  if (a.status === "executed") throw conflict("already_executed", "This change was already made.");
  if (a.status !== "pending_approval") throw conflict("not_pending", `This request is ${a.status}.`);
  if (Date.now() - new Date(a.submitted_at ?? a.created_at).getTime() > APPROVAL_TTL_MS) await expire(db, a, "pending_approval", admin);
  await checkIntact(db, a, "pending_approval", admin);
  const actor = await currentUser(db, admin.tenantId, a.user_id);
  const perm = PERMISSION[a.kind];
  if (!actor || !can(actor.role, perm) || !actor.siteIds.includes(a.site_id)) {
    await db.query("UPDATE ai_actions SET status = 'failed', error = 'requester no longer allowed', decided_at = now(), decided_by = $2 WHERE id = $1 AND status = 'pending_approval'", [id, admin.id]);
    await audit(db, { tenantId: admin.tenantId, userId: admin.id, action: "ai.action.failed", entity: a.kind, details: { actionId: id, error: "requester no longer allowed" } });
    throw conflict("requester_not_allowed", "The person who asked no longer has the right to make this change, so it was not done.");
  }
  return execute(db, a, "pending_approval", actor, admin);
}

export async function rejectAction(db: Db, admin: AuthUser, id: string, note?: string) {
  if (admin.role !== "Admin") throw forbidden("Only an Admin can approve changes.");
  const r = await db.query("UPDATE ai_actions SET status = 'rejected', decided_at = now(), decided_by = $3, decision_note = $4 WHERE id = $1 AND tenant_id = $2 AND status = 'pending_approval' RETURNING kind", [id, admin.tenantId, admin.id, (note ?? "").slice(0, 300) || null]);
  if (!r.rowCount) {
    const a = (await db.query("SELECT status FROM ai_actions WHERE id = $1 AND tenant_id = $2", [id, admin.tenantId])).rows[0];
    if (!a) throw notFound("Proposal");
    throw conflict("not_pending", `This request is ${a.status}.`);
  }
  await audit(db, { tenantId: admin.tenantId, userId: admin.id, action: "ai.action.rejected", entity: r.rows[0].kind, details: { actionId: id, note: note ?? null } });
  return { ok: true };
}

/** The person who asked can withdraw it any time before it is made. */
export async function cancelAction(db: Db, user: AuthUser, id: string) {
  const r = await db.query("UPDATE ai_actions SET status = 'cancelled', decided_at = now() WHERE id = $1 AND tenant_id = $2 AND user_id = $3 AND status IN ('proposed','pending_approval') RETURNING kind", [id, user.tenantId, user.id]);
  if (!r.rowCount) {
    const a = (await db.query("SELECT status FROM ai_actions WHERE id = $1 AND tenant_id = $2 AND user_id = $3", [id, user.tenantId, user.id])).rows[0];
    if (!a) throw notFound("Proposal");
    throw conflict("not_pending", `This proposal is ${a.status}.`);
  }
  await audit(db, { tenantId: user.tenantId, userId: user.id, action: "ai.action.cancelled", entity: r.rows[0].kind, details: { actionId: id } });
  return { ok: true };
}
