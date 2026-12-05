import { describe, expect, it } from "vitest";
import { seedWorld } from "./helpers.js";
import { seedStock, useAiApp } from "./ai-helpers.js";

const t = useAiApp();
const { ctx, as, chat, call, callsThen, toolResult } = t;

const transfer = (o: Record<string, unknown> = {}) => ({ fromLocation: "A-01", toLocation: "B-01", items: [{ sku: "WIDGET-1", quantity: 12 }], reason: "Restock", ...o });
async function propose(role: "Operator" | "Supervisor" | "Manager" | "Admin" | "Viewer", name: string, args: object) {
  ctx.script = callsThen([{ name, args }], "Please review the proposal.");
  const cookie = await as(role);
  const r = await chat(cookie, { message: "do it" });
  const action = r.events.find((e) => e.event === "action")?.data as { id: string; kind: string; summary: string } | undefined;
  return { cookie, action, events: r.events, result: toolResult() };
}
/** The person presses Confirm (it goes to the Admins), then an Admin approves. Returns the Admin's response. */
async function submitAndApprove(cookie: string, id: string) {
  const sub = await call(cookie, "POST", `/ai/actions/${id}/confirm`);
  expect(sub.statusCode, sub.body).toBe(200);
  expect(sub.json().status).toBe("pending_approval");
  return call(await as("Admin"), "POST", `/ai/actions/${id}/approve`);
}
const count = async (table: string) => (await ctx.db.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;
const auditActions = async () => (await ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'ai.%' OR action LIKE 'transfer.%' ORDER BY id")).rows.map((r) => r.action as string);

async function withStock(total = 50) { await seedStock(ctx.db, ctx.world, { loc: "A-01", total }); }

describe("proposing a change", () => {
  it("prepares a card showing exactly what will change, and changes nothing yet", async () => {
    await withStock(50);
    const { action, result, cookie } = await propose("Manager", "propose_transfer", transfer());
    expect(action).toMatchObject({ kind: "transfer" });
    expect(action!.summary).toBe("Transfer request in ATL: 12 × WIDGET-1 from A-01 to B-01");
    expect(result.data).toMatchObject({ status: "awaiting_user_confirmation", proposalId: action!.id });
    const row = (await ctx.db.query("SELECT status, preview FROM ai_actions")).rows[0];
    expect(row.status).toBe("proposed");
    expect(row.preview.lines).toEqual([{ sku: "WIDGET-1", quantity: 12, source: { location: "A-01", before: 50, after: 38 }, destination: { location: "B-01", before: 0, after: 12 } }]);
    expect(row.preview.effect).toMatch(/Stock only moves when the request is completed/);
    expect(await count("transfer_orders")).toBe(0);
    expect(await auditActions()).toEqual(["ai.action.proposed"]);
    const conv = (await call(cookie, "GET", `/ai/conversations/${(await ctx.db.query("SELECT id FROM ai_conversations")).rows[0].id}`)).json();
    expect(conv.actions).toEqual([expect.objectContaining({ id: action!.id, status: "proposed", summary: action!.summary })]);
  });

  it("refuses proposals that cannot work, saying why", async () => {
    await withStock(5);
    const other = await seedWorld(ctx.db, "other");
    await seedStock(ctx.db, other, { sku: "X", loc: "OTHER-LOC", total: 9 });
    const bad = async (args: object) => (await propose("Manager", "propose_transfer", args)).result.error as string;
    expect(await bad(transfer())).toMatch(/Only 5 units of WIDGET-1 are free at A-01 \(asked for 12\)/);
    expect(await bad(transfer({ items: [{ sku: "NOPE", quantity: 1 }] }))).toMatch(/No product with SKU "NOPE"/);
    expect(await bad(transfer({ toLocation: "A-01" }))).toMatch(/same location/);
    expect(await bad(transfer({ fromLocation: "OTHER-LOC" }))).toMatch(/does not exist in ATL/);
    expect(await bad(transfer({ items: [{ sku: "WIDGET-1", quantity: 1 }, { sku: "widget-1", quantity: 2 }] }))).toMatch(/appears twice/);
    expect(await bad(transfer({ items: [{ sku: "WIDGET-1", quantity: 0 }] }))).toMatch(/Invalid arguments/);
    await ctx.db.query("UPDATE locations SET status = 'blocked' WHERE code = 'B-01'");
    expect(await bad(transfer({ items: [{ sku: "WIDGET-1", quantity: 1 }] }))).toMatch(/blocked/);
    expect(await count("ai_actions")).toBe(0);
  });

  it("asks which warehouse when the person has several", async () => {
    await withStock(50);
    const s2 = (await ctx.db.query("INSERT INTO sites(tenant_id, code, name) VALUES ($1,'DAL','Dallas') RETURNING id", [ctx.world.tenantId])).rows[0].id;
    await ctx.db.query("INSERT INTO user_sites(user_id, site_id) VALUES ($1,$2)", [ctx.world.users.Manager.id, s2]);
    expect((await propose("Manager", "propose_transfer", transfer())).result.error).toMatch(/Several warehouses are possible \(ATL, DAL\)/);
    expect((await propose("Manager", "propose_transfer", transfer({ site: "ATL" }))).action).toBeDefined();
  });

  it("follows the role: a Viewer cannot propose, an Operator can transfer but not draft purchases", async () => {
    await withStock(50);
    expect((await propose("Viewer", "propose_transfer", transfer())).result.error).toMatch(/Access denied/);
    expect((await propose("Operator", "propose_transfer", transfer())).action).toBeDefined();
    expect((await propose("Operator", "propose_purchase_draft", { items: [{ sku: "WIDGET-1", quantity: 5 }] })).result.error).toMatch(/Supervisor role or higher/);
    expect(await count("ai_actions")).toBe(1);
  });
});

describe("confirming", () => {
  it("makes the change through the normal transfer logic, verifies it, audits it, and stock still moves only when completed", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_transfer", transfer());
    // Pressing Confirm only sends it to the Admins; nothing is made yet.
    const sub = await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`);
    expect(sub.json()).toEqual({ ok: true, status: "pending_approval" });
    expect(await count("transfer_orders")).toBe(0);
    const r = await call(await as("Admin"), "POST", `/ai/actions/${action!.id}/approve`);
    expect(r.statusCode).toBe(200);
    expect(r.json().result).toMatchObject({ kind: "transfer", lines: 1 });
    const t = (await ctx.db.query("SELECT id, number, type, status, reason, requested_by FROM transfer_orders")).rows[0];
    expect(t).toMatchObject({ type: "internal", status: "requested", reason: "Restock", requested_by: ctx.world.users.Manager.id });
    expect(t.number).toMatch(/^TR-AI-\d{8}-[0-9A-F]{6}$/);
    expect((await ctx.db.query("SELECT quantity FROM transfer_lines")).rows).toEqual([{ quantity: 12 }]);
    expect((await ctx.db.query("SELECT status, result FROM ai_actions")).rows[0]).toMatchObject({ status: "executed", result: { number: t.number } });
    expect(await auditActions()).toEqual(["ai.action.proposed", "ai.action.submitted", "transfer.requested", "ai.action.executed"]);
    expect((await ctx.db.query("SELECT details FROM audit_log WHERE action = 'ai.action.executed'")).rows[0].details).toMatchObject({ requestedBy: ctx.world.users.Manager.id, approvedBy: ctx.world.users.Admin.id });
    expect((await ctx.db.query("SELECT total FROM inventory WHERE location_id = $1", [ctx.world.locationId])).rows[0].total).toBe(50);
    // The people on the floor then complete it on the usual screen, and the ledger records the move.
    const done = await call(cookie, "POST", `/sites/${ctx.world.siteId}/transfer-orders/${t.id}/status`, { status: "completed" });
    expect(done.statusCode).toBe(200);
    expect((await ctx.db.query("SELECT location_id, total FROM inventory ORDER BY total DESC")).rows.map((x) => x.total)).toEqual([38, 12]);
  });

  it("replenishment is recorded as such", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_replenishment", transfer());
    await submitAndApprove(cookie, action!.id);
    expect((await ctx.db.query("SELECT type FROM transfer_orders")).rows).toEqual([{ type: "replenishment" }]);
  });

  it("cannot be sent or made twice, even at the same instant", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_transfer", transfer());
    const both = await Promise.all([call(cookie, "POST", `/ai/actions/${action!.id}/confirm`), call(cookie, "POST", `/ai/actions/${action!.id}/confirm`)]);
    expect(both.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const admin = await as("Admin");
    const two = await Promise.all([call(admin, "POST", `/ai/actions/${action!.id}/approve`), call(admin, "POST", `/ai/actions/${action!.id}/approve`)]);
    expect(two.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(await count("transfer_orders")).toBe(1);
    const again = await call(admin, "POST", `/ai/actions/${action!.id}/approve`);
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe("already_executed");
    expect((await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`)).json().error).toBe("already_executed");
    expect(await count("transfer_orders")).toBe(1);
    expect((await auditActions()).filter((a) => a === "ai.action.executed")).toHaveLength(1);
  });

  it("only the person it was prepared for, in their company, can confirm or cancel it", async () => {
    await withStock(50);
    const { action } = await propose("Manager", "propose_transfer", transfer());
    const sup = await as("Supervisor");
    expect((await call(sup, "POST", `/ai/actions/${action!.id}/confirm`)).statusCode).toBe(404);
    expect((await call(sup, "POST", `/ai/actions/${action!.id}/cancel`)).statusCode).toBe(404);
    const other = await seedWorld(ctx.db, "other");
    expect((await call(await as("Admin", other), "POST", `/ai/actions/${action!.id}/confirm`)).statusCode).toBe(404);
    expect((await call("", "POST", `/ai/actions/${action!.id}/confirm`)).statusCode).toBe(401);
    expect((await call(sup, "POST", "/ai/actions/not-a-uuid/confirm")).statusCode).toBe(400);
    expect(await count("transfer_orders")).toBe(0);
  });

  it("is checked again at confirmation: role lost, proposal expired, edited after it was shown, stock gone", async () => {
    await withStock(50);
    // The role was lowered in the meantime.
    let p = await propose("Manager", "propose_transfer", transfer());
    await ctx.db.query("UPDATE users SET role = 'Viewer' WHERE id = $1", [ctx.world.users.Manager.id]);
    expect((await call(await as("Manager"), "POST", `/ai/actions/${p.action!.id}/confirm`)).statusCode).toBe(403);
    await ctx.db.query("UPDATE users SET role = 'Manager' WHERE id = $1", [ctx.world.users.Manager.id]);

    // Too old.
    p = await propose("Manager", "propose_transfer", transfer());
    await ctx.db.query("UPDATE ai_actions SET created_at = now() - interval '31 minutes' WHERE id = $1", [p.action!.id]);
    const old = await call(p.cookie, "POST", `/ai/actions/${p.action!.id}/confirm`);
    expect(old.statusCode).toBe(410);
    expect((await ctx.db.query("SELECT status FROM ai_actions WHERE id = $1", [p.action!.id])).rows[0].status).toBe("cancelled");

    // Changed in the database after the person saw the card.
    p = await propose("Manager", "propose_transfer", transfer());
    await ctx.db.query("UPDATE ai_actions SET payload = jsonb_set(payload, '{lines,0,quantity}', '49') WHERE id = $1", [p.action!.id]);
    const tam = await call(p.cookie, "POST", `/ai/actions/${p.action!.id}/confirm`);
    expect(tam.statusCode).toBe(409);
    expect(tam.json().error).toBe("tampered");
    expect((await ctx.db.query("SELECT status FROM ai_actions WHERE id = $1", [p.action!.id])).rows[0].status).toBe("failed");
    expect(await auditActions()).toContain("ai.action.rejected");

    // The stock was used up.
    p = await propose("Manager", "propose_transfer", transfer());
    await ctx.db.query("UPDATE inventory SET total = 3");
    const gone = await submitAndApprove(p.cookie, p.action!.id);
    expect(gone.statusCode).toBe(409);
    expect(gone.json().error).toBe("stock_changed");
    expect(await count("transfer_orders")).toBe(0);
  });

  it("leaves nothing half-done when the change fails, and says so in the audit log", async () => {
    await withStock(50);
    const p = await propose("Manager", "propose_transfer", transfer());
    await ctx.db.query("DELETE FROM locations WHERE code = 'B-01'");
    const r = await submitAndApprove(p.cookie, p.action!.id);
    expect(r.statusCode).toBe(404);
    expect(await count("transfer_orders")).toBe(0);
    expect(await count("transfer_lines")).toBe(0);
    expect((await ctx.db.query("SELECT status, error FROM ai_actions")).rows[0]).toMatchObject({ status: "failed" });
    expect(await auditActions()).toEqual(["ai.action.proposed", "ai.action.submitted", "ai.action.failed"]);
  });

  it("can be cancelled once, and not confirmed afterwards", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_transfer", transfer());
    expect((await call(cookie, "POST", `/ai/actions/${action!.id}/cancel`)).statusCode).toBe(200);
    expect((await call(cookie, "POST", `/ai/actions/${action!.id}/cancel`)).statusCode).toBe(409);
    const r = await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("not_pending");
    expect(await count("transfer_orders")).toBe(0);
    expect(await auditActions()).toEqual(["ai.action.proposed", "ai.action.cancelled"]);
  });
});

describe("draft purchase orders", () => {
  it("are saved for review, never sent anywhere, and listed", async () => {
    await withStock(5);
    const { cookie, action } = await propose("Supervisor", "propose_purchase_draft", { supplier: "Acme Supply", note: "Below minimum", items: [{ sku: "WIDGET-1", quantity: 200 }] });
    expect(action?.summary).toBe("Draft purchase order for ATL to Acme Supply: 200 × WIDGET-1");
    expect((await call(cookie, "GET", "/ai/purchase-drafts")).json().drafts).toEqual([]);
    const r = await submitAndApprove(cookie, action!.id);
    expect(r.statusCode).toBe(200);
    const drafts = (await call(cookie, "GET", "/ai/purchase-drafts")).json().drafts;
    expect(drafts).toEqual([expect.objectContaining({ number: r.json().result.number, supplier: "Acme Supply", site: "ATL", lines: [{ sku: "WIDGET-1", name: "Widget", quantity: 200 }] })]);
    expect(await count("inbound_orders")).toBe(0);
    expect(await count("transfer_orders")).toBe(0);
    expect((await call(await as("Operator"), "POST", `/ai/actions/${action!.id}/confirm`)).statusCode).toBe(404);
  });
});

describe("approval by an Admin", () => {
  it("an Admin sees the waiting requests (their own company only) and only an Admin can decide", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_transfer", transfer());
    await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`);
    const admin = await as("Admin");
    const list = (await call(admin, "GET", "/ai/approvals")).json().approvals;
    expect(list).toEqual([expect.objectContaining({ id: action!.id, requestedBy: expect.any(String), site: "ATL", status: "pending_approval" })]);
    expect((await call(admin, "GET", "/ai/status")).json().pendingApprovals).toBe(1);
    for (const role of ["Operator", "Supervisor", "Manager"] as const) {
      const c = await as(role);
      expect((await call(c, "GET", "/ai/approvals")).statusCode).toBe(403);
      expect((await call(c, "POST", `/ai/actions/${action!.id}/approve`)).statusCode).toBe(403);
      expect((await call(c, "POST", `/ai/actions/${action!.id}/reject`, {})).statusCode).toBe(403);
    }
    const other = await seedWorld(ctx.db, "other");
    const foreign = await as("Admin", other);
    expect((await call(foreign, "GET", "/ai/approvals")).json().approvals).toEqual([]);
    expect((await call(foreign, "POST", `/ai/actions/${action!.id}/approve`)).statusCode).toBe(404);
    expect((await call(foreign, "POST", `/ai/actions/${action!.id}/reject`, {})).statusCode).toBe(404);
    expect(await count("transfer_orders")).toBe(0);
  });

  it("the person cannot approve their own request, and can still withdraw it while it waits", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_transfer", transfer());
    await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`);
    expect((await call(cookie, "POST", `/ai/actions/${action!.id}/approve`)).statusCode).toBe(403);
    expect((await call(cookie, "POST", `/ai/actions/${action!.id}/cancel`)).statusCode).toBe(200);
    expect((await call(await as("Admin"), "POST", `/ai/actions/${action!.id}/approve`)).statusCode).toBe(409);
    expect(await count("transfer_orders")).toBe(0);
  });

  it("an Admin can reject it with a reason: nothing is made, the requester sees why", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Manager", "propose_transfer", transfer());
    await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`);
    const admin = await as("Admin");
    expect((await call(admin, "POST", `/ai/actions/${action!.id}/reject`, { note: "Wait for the delivery" })).statusCode).toBe(200);
    expect((await call(admin, "POST", `/ai/actions/${action!.id}/approve`)).statusCode).toBe(409);
    expect(await count("transfer_orders")).toBe(0);
    expect(await auditActions()).toEqual(["ai.action.proposed", "ai.action.submitted", "ai.action.rejected"]);
    const conv = (await call(cookie, "GET", "/ai/conversations")).json().conversations[0];
    const seen = (await call(cookie, "GET", `/ai/conversations/${conv.id}`)).json().actions[0];
    expect(seen).toMatchObject({ status: "rejected", note: "Wait for the delivery" });
  });

  it("an Admin's own request is made on their confirmation alone", async () => {
    await withStock(50);
    const { cookie, action } = await propose("Admin", "propose_transfer", transfer());
    const r = await call(cookie, "POST", `/ai/actions/${action!.id}/confirm`);
    expect(r.statusCode).toBe(200);
    expect(r.json().status).toBe("executed");
    expect(await count("transfer_orders")).toBe(1);
  });

  it("is made with the requester's current rights: lost role or warehouse means it is not made", async () => {
    await withStock(50);
    let p = await propose("Manager", "propose_transfer", transfer());
    await call(p.cookie, "POST", `/ai/actions/${p.action!.id}/confirm`);
    await ctx.db.query("UPDATE users SET role = 'Viewer' WHERE id = $1", [ctx.world.users.Manager.id]);
    const r = await call(await as("Admin"), "POST", `/ai/actions/${p.action!.id}/approve`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toBe("requester_not_allowed");
    await ctx.db.query("UPDATE users SET role = 'Manager' WHERE id = $1", [ctx.world.users.Manager.id]);
    p = await propose("Manager", "propose_transfer", transfer());
    await call(p.cookie, "POST", `/ai/actions/${p.action!.id}/confirm`);
    await ctx.db.query("UPDATE users SET active = false WHERE id = $1", [ctx.world.users.Manager.id]);
    expect((await call(await as("Admin"), "POST", `/ai/actions/${p.action!.id}/approve`)).statusCode).toBe(409);
    expect(await count("transfer_orders")).toBe(0);
  });

  it("lapses after a day, and a tampered request is refused at approval", async () => {
    await withStock(50);
    let p = await propose("Manager", "propose_transfer", transfer());
    await call(p.cookie, "POST", `/ai/actions/${p.action!.id}/confirm`);
    await ctx.db.query("UPDATE ai_actions SET submitted_at = now() - interval '25 hours' WHERE id = $1", [p.action!.id]);
    expect((await call(await as("Admin"), "POST", `/ai/actions/${p.action!.id}/approve`)).statusCode).toBe(410);
    p = await propose("Manager", "propose_transfer", transfer());
    await call(p.cookie, "POST", `/ai/actions/${p.action!.id}/confirm`);
    await ctx.db.query("UPDATE ai_actions SET payload = jsonb_set(payload, '{lines,0,quantity}', '40') WHERE id = $1", [p.action!.id]);
    const r = await call(await as("Admin"), "POST", `/ai/actions/${p.action!.id}/approve`);
    expect(r.json().error).toBe("tampered");
    expect(await count("transfer_orders")).toBe(0);
  });
});
