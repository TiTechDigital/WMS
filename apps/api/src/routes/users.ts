import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { createHash, randomBytes } from "node:crypto";
import { withTx, type Db, type Tx } from "../db.js";
import { config } from "../config.js";
import { audit } from "../audit.js";
import { hashPassword } from "../auth/password.js";
import { requirePermission, requireStepUp } from "../plugins/auth.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { localeOf, translate } from "../i18n.js";
import { inviteMail, passwordResetMail, sendMail } from "../services/mail.js";
import { MODULES, isModule } from "@/lib/domain/modules";
import { ROLES } from "@/lib/domain/permissions";

const Id = z.string().uuid();
const Mods = z.array(z.string().refine(isModule, "Unknown screen")).max(MODULES.length).transform((l) => [...new Set(l)]);
const Fields = {
  name: z.string().trim().min(1).max(120),
  role: z.enum(ROLES),
  siteIds: z.array(Id).min(1, "Choose at least one site").max(50),
  extraModules: Mods,
  hiddenModules: Mods,
};
const Portal = z.string().trim().min(1).max(200);
const Create = z.object({ email: z.string().trim().toLowerCase().email().max(200), ...Fields, extraModules: Fields.extraModules.default([]), hiddenModules: Fields.hiddenModules.default([]), portalCustomer: Portal.optional() }).strict();
const Patch = z.object({ ...Fields, active: z.boolean(), portalCustomer: Portal.nullable() }).partial().strict();

const COLUMNS = `u.id, u.email, u.name, u.role, u.active, u.password_set AS "passwordSet", u.extra_modules AS "extraModules", u.hidden_modules AS "hiddenModules", u.portal_customer AS "portalCustomer", u.created_at AS "createdAt",
  COALESCE((SELECT array_agg(us.site_id) FROM user_sites us WHERE us.user_id = u.id), '{}') AS "siteIds"`;

/** Mints a one-time link that lets the person choose their password. Any older unused link is cancelled. */
async function issueLink(tx: Tx, userId: string, hours: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await tx.query("DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL", [userId]);
  await tx.query("INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1,$2, now() + make_interval(secs => $3))", [userId, createHash("sha256").update(token).digest("hex"), Math.round(hours * 3600)]);
  return `${config.appUrl}/reset-password?token=${token}&invite=1`;
}

async function ownSites(tx: Db | Tx, tenantId: string, siteIds: string[]) {
  const ok = (await tx.query("SELECT id FROM sites WHERE tenant_id = $1 AND id = ANY($2::uuid[])", [tenantId, siteIds])).rows.length;
  if (ok !== new Set(siteIds).size) throw new HttpError(422, "unknown_site", "One of the chosen sites does not exist.");
}

export function userRoutes(app: FastifyInstance, db: Db) {
  app.get("/users", async (req) => {
    const u = requirePermission(req, "users.manage");
    const rows = (await db.query(`SELECT ${COLUMNS} FROM users u WHERE u.tenant_id = $1 ORDER BY u.active DESC, u.name`, [u.tenantId])).rows;
    return { users: rows };
  });

  app.post("/users", async (req, reply) => {
    const u = requirePermission(req, "users.manage");
    requireStepUp(req);
    const b = Create.parse(req.body);
    if (b.portalCustomer && b.role !== "Viewer") throw new HttpError(422, "portal_role", "A customer-portal login must have the Viewer role.");
    await ownSites(db, u.tenantId, b.siteIds);
    const company = (await db.query("SELECT name, slug FROM tenants WHERE id = $1", [u.tenantId])).rows[0] as { name: string; slug: string };
    let id = "", link = "";
    try {
      await withTx(db, async (tx) => {
        // Nobody knows this password: the person chooses theirs from the invitation link.
        const hash = await hashPassword(randomBytes(24).toString("hex"));
        id = (await tx.query(
          `INSERT INTO users(tenant_id, email, name, role, password_hash, password_set, extra_modules, hidden_modules, created_by, portal_customer) VALUES ($1,$2,$3,$4,$5,false,$6,$7,$8,$9) RETURNING id`,
          [u.tenantId, b.email, b.name, b.role, hash, b.extraModules, b.hiddenModules, u.id, b.portalCustomer ?? null])).rows[0].id;
        await tx.query("INSERT INTO user_sites(user_id, site_id) SELECT $1, unnest($2::uuid[])", [id, b.siteIds]);
        link = await issueLink(tx, id, config.inviteTtlHours);
        await audit(tx, { tenantId: u.tenantId, userId: u.id, action: "user.created", entity: b.email, details: { role: b.role, sites: b.siteIds.length, extra: b.extraModules, hidden: b.hiddenModules } });
      });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw conflict("email_taken", "Someone with this email already has an account.");
      throw e;
    }
    const mail = await sendMail({ to: b.email, ...inviteMail({ name: b.name, invitedBy: u.name, company: company.name, companyCode: company.slug, role: b.role, link, days: config.inviteTtlHours / 24, locale: localeOf(req) }) }, req.log);
    return reply.code(201).send({ id, mailSent: mail.sent, ...(mail.sent ? {} : { mailProblem: translate(mail.reason ?? "", localeOf(req)) }) });
  });

  app.patch("/users/:id", async (req) => {
    const u = requirePermission(req, "users.manage");
    requireStepUp(req);
    const id = Id.parse((req.params as { id: string }).id);
    const b = Patch.parse(req.body);
    const target = (await db.query("SELECT id, email, role, active, password_set, portal_customer FROM users WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!target) throw notFound("User");
    // Only an Admin gets here, and never edits themselves out of it: so the company always keeps an Admin who can sign in.
    const demotes = (b.role !== undefined && b.role !== "Admin") || b.active === false;
    if (id === u.id && demotes) throw conflict("own_account", "You cannot remove your own Admin access or deactivate yourself. Ask another Admin.");
    if (b.siteIds) await ownSites(db, u.tenantId, b.siteIds);
    if ((b.portalCustomer === undefined ? target.portal_customer : b.portalCustomer) && (b.role ?? target.role) !== "Viewer") throw new HttpError(422, "portal_role", "A customer-portal login must have the Viewer role.");
    await withTx(db, async (tx) => {
      const sets: string[] = [], vals: unknown[] = [id, u.tenantId];
      const set = (col: string, v: unknown) => { vals.push(v); sets.push(`${col} = $${vals.length}`); };
      if (b.name !== undefined) set("name", b.name);
      if (b.role !== undefined) set("role", b.role);
      if (b.active !== undefined) set("active", b.active);
      if (b.extraModules !== undefined) set("extra_modules", b.extraModules);
      if (b.hiddenModules !== undefined) set("hidden_modules", b.hiddenModules);
      if (b.portalCustomer !== undefined) set("portal_customer", b.portalCustomer);
      if (sets.length) await tx.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $1 AND tenant_id = $2`, vals);
      if (b.siteIds) {
        await tx.query("DELETE FROM user_sites WHERE user_id = $1", [id]);
        await tx.query("INSERT INTO user_sites(user_id, site_id) SELECT $1, unnest($2::uuid[])", [id, b.siteIds]);
      }
      if (b.active === false) await tx.query("DELETE FROM sessions WHERE user_id = $1", [id]);
      const action = b.active === false ? "user.deactivated" : b.active === true && !target.active ? "user.reactivated" : "user.updated";
      await audit(tx, { tenantId: u.tenantId, userId: u.id, action, entity: target.email, details: { ...b } });
    });
    return { ok: true };
  });

  /** Sends the invitation again (for someone who has not chosen a password yet) or a password-reset link (for everyone else). */
  app.post("/users/:id/invite", async (req) => {
    const u = requirePermission(req, "users.manage");
    const id = Id.parse((req.params as { id: string }).id);
    const t = (await db.query("SELECT id, email, name, role, active, password_set FROM users WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!t) throw notFound("User");
    if (!t.active) throw conflict("inactive", "This account is deactivated. Reactivate it first.");
    if ((await db.query("SELECT 1 FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 minute'", [id])).rowCount) throw new HttpError(429, "too_soon", "An email was just sent. Wait a minute before sending another.");
    const company = (await db.query("SELECT name, slug FROM tenants WHERE id = $1", [u.tenantId])).rows[0] as { name: string; slug: string };
    let link = "";
    await withTx(db, async (tx) => { link = await issueLink(tx, id, t.password_set ? config.resetTtlMinutes / 60 : config.inviteTtlHours); });
    const mail = await sendMail({
      to: t.email,
      ...(t.password_set ? passwordResetMail({ name: t.name, link, minutes: config.resetTtlMinutes, locale: localeOf(req) }) : inviteMail({ name: t.name, invitedBy: u.name, company: company.name, companyCode: company.slug, role: t.role, link, days: config.inviteTtlHours / 24, locale: localeOf(req) })),
    }, req.log);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: t.password_set ? "user.reset_sent" : "user.invite_resent", entity: t.email });
    if (!mail.sent) throw new HttpError(502, "mail_failed", `The email could not be sent: ${mail.reason ?? "unknown reason"}`);
    return { ok: true };
  });
}
