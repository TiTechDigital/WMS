import type { FastifyInstance, FastifyRequest } from "fastify";
import { isPrivateHost, refuseServerPrint, resolvePrintPolicy, type PrintPolicy } from "../net-policy.js";
import { z } from "zod";
import net from "node:net";
import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { Db } from "../db.js";
import { audit } from "../audit.js";
import { requireAuth, requirePermission, requireStepUp } from "../plugins/auth.js";
import { runAsTenant } from "../db.js";
import { bindSessionToDevice, deleteDeviceSessions } from "../auth/sessions.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { LABEL_KINDS, validateTemplate, type LabelKind } from "@/lib/label-template";

const Id = z.string().uuid();
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
const ENROLL_MINUTES = 60;
/** What the handheld flows ask of people. Every company starts with these and may change them. */
export const DEFAULT_RULES = { confirmLocation: true, shortPickReason: false, fefo: "warn" as "off" | "warn" | "block" };
const Rules = z.object({ confirmLocation: z.boolean(), shortPickReason: z.boolean(), fefo: z.enum(["off", "warn", "block"]) });
/** Settings an Admin can push to a handheld. The device applies them when it checks in. */
const DeviceConfig = z.object({
  scanner: z.object({ suffix: z.enum(["Enter", "Tab"]), prefix: z.string().max(4), maxGapMs: z.number().int().min(20).max(500), minLength: z.number().int().min(2).max(20) }).partial().strict(),
  print: z.object({ mode: z.enum(["download", "browser-print", "server"]), agentUrl: z.string().url().max(200), printerId: Id.nullable() }).partial().strict(),
  feedback: z.object({ sound: z.boolean(), vibrate: z.boolean() }).partial().strict(),
}).partial().strict();
const Health = z.object({ battery: z.number().int().min(0).max(100).optional(), charging: z.boolean().optional(), network: z.string().max(20).optional(), version: z.string().max(30).optional(), online: z.boolean().optional() }).strict();

export { isPrivateHost };

const Create = z.object({
  kind: z.enum(["handheld", "printer", "agent"]),
  name: z.string().trim().min(1).max(80),
  siteId: Id.nullable().optional(),
  agentId: Id.nullable().optional(),
  host: z.string().trim().max(15).optional(),
  port: z.number().int().min(1).max(65535).optional(),
}).strict().refine((b) => b.kind !== "printer" || (b.host && isPrivateHost(b.host)), { message: "A printer needs a local network address such as 192.168.1.50.", path: ["host"] });
const Patch = z.object({
  name: z.string().trim().min(1).max(80),
  siteId: Id.nullable(),
  active: z.boolean(),
  host: z.string().trim().max(15),
  port: z.number().int().min(1).max(65535),
  agentId: Id.nullable(),
}).partial().strict().refine((b) => b.host === undefined || isPrivateHost(b.host), { message: "A printer needs a local network address such as 192.168.1.50.", path: ["host"] });

const COLS = `d.config, d.command, d.health, d.id, d.kind, d.name, d.active, d.host, d.port, d.site_id AS "siteId", d.agent_id AS "agentId", s.code AS "siteCode", d.enrolled_at AS "enrolledAt", d.last_seen_at AS "lastSeenAt", d.created_at AS "createdAt",
  (d.enrollment_code_hash IS NOT NULL AND d.enrollment_expires_at > now()) AS "awaitingEnrollment"`;

/** Sends raw ZPL to a printer's port 9100. */
export function sendToPrinter(host: string, port: number, data: string, timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    // Defence in depth: whatever called this, never connect to anything but a private IPv4 literal (no name lookup happens).
    if (!isPrivateHost(host)) return reject(new Error("Refused: not a local network address."));
    const sock = net.connect({ host, port });
    const done = (err?: Error) => { sock.destroy(); err ? reject(err) : resolve(); };
    sock.setTimeout(timeoutMs, () => done(new Error("The printer did not answer.")));
    sock.once("error", (e) => done(e));
    sock.once("connect", () => sock.end(Buffer.from(data, "utf8"), () => done()));
  });
}

/** A label is a few hundred bytes to a few tens of KB with an embedded graphic; anything bigger is not a label. */
export const MAX_ZPL_BYTES = 100_000;

export function deviceRoutes(app: FastifyInstance, db: Db, opts: { send?: typeof sendToPrinter; printPolicy?: PrintPolicy } = {}) {
  const send = opts.send ?? sendToPrinter;
  const policy = opts.printPolicy ?? resolvePrintPolicy(process.env);
  const ownedAgent = async (tenantId: string, id: string) => {
    if (!(await db.query("SELECT 1 FROM devices WHERE id = $1 AND tenant_id = $2 AND kind = 'agent'", [id, tenantId])).rowCount) throw new HttpError(422, "bad_agent", "Choose a print agent registered for this company.");
  };

  /** Admins see everything; anyone signed in may list printers to choose one. */
  app.get("/devices", async (req) => {
    const u = requireAuth(req);
    const admin = u.role === "Admin";
    const rows = (await db.query(`SELECT ${COLS} FROM devices d LEFT JOIN sites s ON s.id = d.site_id WHERE d.tenant_id = $1 ${admin ? "" : "AND d.kind = 'printer' AND d.active"} ORDER BY d.kind, d.name`, [u.tenantId])).rows;
    return { devices: admin ? rows : rows.map(({ host: _h, port: _p, config: _c, command: _m, health: _x, ...r }) => r) };
  });

  app.post("/devices", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    requireStepUp(req); // enrolling hardware
    const b = Create.parse(req.body);
    const code = b.kind !== "printer" ? newCode() : null;
    if (b.agentId) await ownedAgent(u.tenantId, b.agentId);
    try {
      const id = (await db.query(
        `INSERT INTO devices(tenant_id, site_id, kind, name, host, port, created_by, enrollment_code_hash, enrollment_expires_at, agent_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $8::text IS NULL THEN NULL ELSE now() + make_interval(mins => $9) END, $10) RETURNING id`,
        [u.tenantId, b.siteId ?? null, b.kind, b.name, b.host ?? null, b.kind === "printer" ? (b.port ?? 9100) : null, u.id, code ? sha(code) : null, ENROLL_MINUTES, b.kind === "printer" ? (b.agentId ?? null) : null])).rows[0].id as string;
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "device.created", entity: b.name, details: { kind: b.kind } });
      return reply.code(201).send({ id, ...(code ? { enrollmentCode: code, expiresInMinutes: ENROLL_MINUTES } : {}) });
    } catch (e) {
      if ((e as { code?: string }).code === "23505") throw conflict("name_taken", "A device with that name already exists.");
      throw e;
    }
  });

  app.patch("/devices/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = Patch.parse(req.body);
    const cur = (await db.query("SELECT id, kind FROM devices WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!cur) throw notFound("Device");
    if (b.agentId) await ownedAgent(u.tenantId, b.agentId);
    await db.query(
      `UPDATE devices SET name = COALESCE($3, name), site_id = CASE WHEN $4::boolean THEN $5 ELSE site_id END, active = COALESCE($6, active), host = COALESCE($7, host), port = COALESCE($8, port),
         agent_id = CASE WHEN $9::boolean AND kind = 'printer' THEN $10 ELSE agent_id END WHERE id = $1 AND tenant_id = $2`,
      [id, u.tenantId, b.name ?? null, "siteId" in b, b.siteId ?? null, b.active ?? null, b.host ?? null, b.port ?? null, "agentId" in b, b.agentId ?? null]);
    if (b.active === false) await deleteDeviceSessions(db, id);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: b.active === false ? "device.disabled" : "device.updated", entity: id, details: {} });
    return { ok: true };
  });

  /** A new code replaces the old one and cuts the device off until it enrols again. */
  app.post("/devices/:id/enrollment", async (req) => {
    const u = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const { id } = z.object({ id: Id }).parse(req.params);
    const code = newCode();
    const r = await db.query("UPDATE devices SET enrollment_code_hash = $3, enrollment_expires_at = now() + make_interval(mins => $4), token_hash = NULL, enrolled_at = NULL WHERE id = $1 AND tenant_id = $2 AND kind IN ('handheld','agent')", [id, u.tenantId, sha(code), ENROLL_MINUTES]);
    if (!r.rowCount) throw notFound("Device");
    await deleteDeviceSessions(db, id);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "device.reenroll", entity: id, details: {} });
    return { enrollmentCode: code, expiresInMinutes: ENROLL_MINUTES };
  });

  app.delete("/devices/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("DELETE FROM devices WHERE id = $1 AND tenant_id = $2", [id, u.tenantId]);
    if (!r.rowCount) throw notFound("Device"); // the sessions opened on it went with it (ON DELETE CASCADE)
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "device.deleted", entity: id, details: {} });
    return { ok: true };
  });

  /** The handheld swaps its one-time code for a token that only it keeps. The code works once and expires. */
  app.post("/devices/enroll", async (req) => {
    const u = requireAuth(req);
    const { code } = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, "Enter the 8-character code.") }).parse(req.body);
    const token = randomBytes(32).toString("base64url");
    const r = await db.query(
      `UPDATE devices SET token_hash = $3, enrolled_at = now(), last_seen_at = now(), enrollment_code_hash = NULL, enrollment_expires_at = NULL
       WHERE tenant_id = $1 AND kind = 'handheld' AND enrollment_code_hash = $2 AND enrollment_expires_at > now() AND active RETURNING id, name`, [u.tenantId, sha(code), sha(token)]);
    if (!r.rowCount) throw new HttpError(422, "bad_code", "This code is not valid or has expired. Ask an Admin for a new one.");
    // The session that enrolled the handheld becomes bound to it: from now on it works only from this device.
    await bindSessionToDevice(db, u.sessionId, r.rows[0].id);
    return { deviceId: r.rows[0].id as string, name: r.rows[0].name as string, token };
  });

  /** A handheld checks in. Anything but "active: true" means it must lock itself. */
  app.post("/devices/heartbeat", async (req) => {
    const u = requireAuth(req);
    const b = z.object({ deviceId: Id, token: z.string().min(20).max(100), health: Health.optional(), ack: z.enum(["reload", "signout", "wipe"]).optional() }).parse(req.body);
    const d = (await db.query("SELECT id, name, active, token_hash, config, command FROM devices WHERE id = $1 AND tenant_id = $2 AND kind = 'handheld'", [b.deviceId, u.tenantId])).rows[0];
    const given = Buffer.from(sha(b.token)), have = Buffer.from(d?.token_hash ?? "");
    if (!d || !d.token_hash || given.length !== have.length || !timingSafeEqual(given, have)) return { active: false, reason: "not_enrolled" };
    if (!d.active) return { active: false, reason: "disabled" };
    // A command is carried out once: the device says so (ack) on its next check-in and only then does the server forget it.
    const done = b.ack !== undefined && b.ack === d.command;
    await db.query("UPDATE devices SET last_seen_at = now(), health = COALESCE($2::jsonb, health), command = CASE WHEN $3::boolean THEN NULL ELSE command END, command_at = CASE WHEN $3::boolean THEN NULL ELSE command_at END WHERE id = $1", [d.id, b.health ? JSON.stringify(b.health) : null, done]);
    return { active: true, name: d.name as string, config: d.config ?? {}, command: done ? null : (d.command as string | null) };
  });

  /** An Admin sets what a handheld should use (scanner, printing, sound). It takes effect at the device's next check-in. */
  app.put("/devices/:id/config", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const cfg = DeviceConfig.parse(req.body);
    if (cfg.print?.printerId && !(await db.query("SELECT 1 FROM devices WHERE id = $1 AND tenant_id = $2 AND kind = 'printer'", [cfg.print.printerId, u.tenantId])).rowCount) throw new HttpError(422, "bad_printer", "Choose a printer registered for this company.");
    const r = await db.query("UPDATE devices SET config = $3::jsonb WHERE id = $1 AND tenant_id = $2 AND kind = 'handheld'", [id, u.tenantId, JSON.stringify(cfg)]);
    if (!r.rowCount) throw notFound("Device");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "device.configured", entity: id, details: cfg });
    return { ok: true };
  });

  /** Asks a handheld to reload, sign out, or wipe what it keeps locally, at its next check-in. Null cancels. */
  app.post("/devices/:id/command", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const { command } = z.object({ command: z.enum(["reload", "signout", "wipe"]).nullable() }).strict().parse(req.body);
    const r = await db.query("UPDATE devices SET command = $3, command_at = CASE WHEN $3::text IS NULL THEN NULL ELSE now() END WHERE id = $1 AND tenant_id = $2 AND kind = 'handheld'", [id, u.tenantId, command]);
    if (!r.rowCount) throw notFound("Device");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "device.command", entity: id, details: { command } });
    return { ok: true };
  });

  /* ───────── Label designs ───────── */
  app.get("/label-templates", async (req) => {
    const u = requireAuth(req);
    const rows = (await db.query("SELECT kind, template FROM label_templates WHERE tenant_id = $1", [u.tenantId])).rows;
    return { templates: Object.fromEntries(rows.map((r) => [r.kind as string, r.template])) };
  });
  app.put("/label-templates/:kind", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { kind } = z.object({ kind: z.enum(LABEL_KINDS as [LabelKind, ...LabelKind[]]) }).parse(req.params);
    const t = req.body as { kind?: string };
    const problems = validateTemplate(t);
    if (problems.length) throw new HttpError(422, "bad_template", problems[0]);
    if (t.kind !== kind) throw new HttpError(422, "bad_template", "The design is for a different kind of label.");
    await db.query("INSERT INTO label_templates(tenant_id, kind, template, updated_by) VALUES ($1,$2,$3,$4) ON CONFLICT (tenant_id, kind) DO UPDATE SET template = EXCLUDED.template, updated_by = EXCLUDED.updated_by, updated_at = now()", [u.tenantId, kind, JSON.stringify(t), u.id]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "label.template.saved", entity: kind, details: {} });
    return { ok: true };
  });
  app.delete("/label-templates/:kind", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { kind } = z.object({ kind: z.enum(LABEL_KINDS as [LabelKind, ...LabelKind[]]) }).parse(req.params);
    await db.query("DELETE FROM label_templates WHERE tenant_id = $1 AND kind = $2", [u.tenantId, kind]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "label.template.removed", entity: kind, details: {} });
    return { ok: true };
  });

  /** Prints ZPL on a registered network printer. Only works when this server can reach the printer's network. */
  app.post("/devices/:id/print", async (req) => {
    const u = requirePermission(req, "ship.label");
    const { id } = z.object({ id: Id }).parse(req.params);
    const { zpl } = z.object({ zpl: z.string().min(3).max(MAX_ZPL_BYTES) }).parse(req.body);
    const p = (await db.query("SELECT name, host, port, active, agent_id FROM devices WHERE id = $1 AND tenant_id = $2 AND kind = 'printer'", [id, u.tenantId])).rows[0];
    if (!p) throw notFound("Printer");
    if (!p.active) throw conflict("printer_disabled", "This printer is switched off.");
    if (!isPrivateHost(p.host)) throw new HttpError(422, "bad_host", "A printer needs a local network address such as 192.168.1.50.");
    if (p.agent_id) {
      // The server cannot reach this printer itself: leave the label for the print agent on its network.
      const job = (await db.query("INSERT INTO print_jobs(tenant_id, printer_id, zpl, requested_by) VALUES ($1,$2,$3,$4) RETURNING id", [u.tenantId, id, zpl, u.id])).rows[0].id as string;
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "label.queued", entity: p.name, details: { bytes: zpl.length, via: "agent" } });
      return { ok: true, queued: true, jobId: job };
    }
    // No print agent: the server itself would open a TCP connection. Cloud deployments do not allow that by default (a printer address there is
    // the host's own internal network, not the customer's). Use a print agent inside the warehouse network instead.
    const refused = refuseServerPrint(policy, p.host, p.port ?? 9100);
    if (refused) {
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "label.print_refused", entity: p.name, details: { reason: refused } });
      if (refused === "server_printing_disabled") throw new HttpError(409, refused, "This server does not print to local networks directly. Install the print agent in the warehouse and choose it for this printer, or download the label.");
      throw new HttpError(422, refused, "This printer address or port is not allowed for printing from the server.");
    }
    try { await send(p.host, p.port ?? 9100, zpl); } catch (e) {
      // The reason (refused, timed out, no route) says what exists on the network, so it goes to the log and the audit trail, never to the caller.
      req.log.warn({ printer: p.name, code: (e as NodeJS.ErrnoException).code ?? "unknown" }, "direct print failed");
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "label.print_failed", entity: p.name, details: { code: (e as NodeJS.ErrnoException).code ?? "unknown", bytes: zpl.length } });
      throw new HttpError(502, "printer_unreachable", "The printer could not be reached.");
    }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "label.printed", entity: p.name, details: { bytes: zpl.length } });
    return { ok: true };
  });

  /** Recent labels sent through a print agent, so an Admin can see what was printed or why not. */
  app.get("/devices/print-jobs", async (req) => {
    const u = requirePermission(req, "settings.edit");
    await db.query("UPDATE print_jobs SET status = 'failed', error = 'The print agent did not collect this label.', finished_at = now() WHERE tenant_id = $1 AND status = 'queued' AND created_at < now() - interval '30 minutes'", [u.tenantId]);
    const rows = (await db.query(`SELECT j.id, p.name AS printer, j.status, j.error, j.created_at AS "createdAt", j.finished_at AS "finishedAt" FROM print_jobs j JOIN devices p ON p.id = j.printer_id WHERE j.tenant_id = $1 ORDER BY j.created_at DESC LIMIT 20`, [u.tenantId])).rows;
    return { jobs: rows };
  });

  /** Whether handheld writes must come from an enrolled device. Anyone signed in can read it (the handheld screen needs to know). */
  app.get("/device-policy", async (req) => {
    const u = requireAuth(req);
    const r = (await db.query("SELECT require_enrolled_handhelds AS r, operators_need_device AS o, handheld_rules AS rules FROM tenants WHERE id = $1", [u.tenantId])).rows[0];
    return { requireEnrolledHandhelds: !!r?.r, operatorsNeedDevice: !!r?.o, rules: { ...DEFAULT_RULES, ...(r?.rules ?? {}) } };
  });
  app.put("/device-policy", async (req) => {
    const u = requirePermission(req, "settings.edit");
    requireStepUp(req);
    const b = z.object({ requireEnrolledHandhelds: z.boolean().optional(), operatorsNeedDevice: z.boolean().optional(), rules: Rules.partial().strict().optional() }).strict().parse(req.body);
    await db.query(
      "UPDATE tenants SET require_enrolled_handhelds = COALESCE($2, require_enrolled_handhelds), operators_need_device = COALESCE($4, operators_need_device), handheld_rules = handheld_rules || $3::jsonb WHERE id = $1",
      [u.tenantId, b.requireEnrolledHandhelds ?? null, JSON.stringify(b.rules ?? {}), b.operatorsNeedDevice ?? null]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "device.policy", entity: "handhelds", details: b });
    return { ok: true };
  });

  /* ───────── Print agent: a program on the warehouse network. It has no user login, only its own key. ───────── */
  /** Identifies the agent from its key (a narrow database function answers before any company is known), then runs `fn` as that agent's company. */
  const asAgent = async <T>(req: FastifyRequest, fn: (a: { id: string; tenantId: string }) => Promise<T>): Promise<T> => {
    const a = await agentOf(req);
    return runAsTenant(a.tenantId, () => fn(a));
  };
  const agentOf = async (req: FastifyRequest) => {
    const m = /^Bearer ([0-9a-f-]{36})\.([A-Za-z0-9_-]{20,100})$/.exec(String(req.headers.authorization ?? ""));
    const d = m ? (await db.query("SELECT * FROM auth_agent($1)", [m[1]])).rows[0] : null;
    const given = Buffer.from(sha(m?.[2] ?? "")), have = Buffer.from(d?.token_hash ?? "");
    if (!d || !d.token_hash || given.length !== have.length || !timingSafeEqual(given, have)) throw new HttpError(401, "bad_agent_key", "The print agent key is not valid.");
    if (!d.active) throw new HttpError(403, "agent_disabled", "This print agent is switched off.");
    await runAsTenant(d.tenant_id, () => db.query("UPDATE devices SET last_seen_at = now() WHERE id = $1", [d.id]));
    return { id: d.id as string, tenantId: d.tenant_id as string };
  };

  app.post("/agent/enroll", async (req) => {
    const { code } = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/) }).parse(req.body);
    const token = randomBytes(32).toString("base64url");
    const r = await db.query("SELECT * FROM auth_agent_enroll($1, $2)", [sha(code), sha(token)]);
    if (!r.rowCount) throw new HttpError(422, "bad_code", "This code is not valid or has expired. Ask an Admin for a new one.");
    return { name: r.rows[0].name as string, key: `${r.rows[0].id}.${token}` };
  });

  /** The agent asks for labels waiting for its printers. A job not confirmed within a minute is offered again. */
  app.get("/agent/jobs", async (req) => {
    return asAgent(req, async (a) => {
    const rows = (await db.query(
      `WITH picked AS (
         SELECT j.id FROM print_jobs j JOIN devices p ON p.id = j.printer_id
         WHERE p.agent_id = $1 AND p.tenant_id = $2 AND p.active AND (j.status = 'queued' OR (j.status = 'printing' AND j.claimed_at < now() - interval '60 seconds'))
         ORDER BY j.created_at LIMIT 10 FOR UPDATE OF j SKIP LOCKED)
       UPDATE print_jobs j SET status = 'printing', claimed_at = now() FROM picked, devices p
       WHERE j.id = picked.id AND p.id = j.printer_id RETURNING j.id, j.zpl, p.host, p.port`, [a.id, a.tenantId])).rows;
    return { jobs: rows };
    });
  });

  app.post("/agent/jobs/:id/result", async (req) => {
    return asAgent(req, async (a) => {
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = z.object({ ok: z.boolean(), error: z.string().max(300).optional() }).strict().parse(req.body);
    const r = await db.query(
      `UPDATE print_jobs j SET status = $3, error = $4, finished_at = now() FROM devices p
       WHERE j.id = $1 AND j.tenant_id = $2 AND p.id = j.printer_id AND p.agent_id = $5 AND j.status = 'printing' RETURNING j.requested_by, p.name`, [id, a.tenantId, b.ok ? "printed" : "failed", b.ok ? null : (b.error ?? "The printer did not accept the label."), a.id]);
    if (!r.rowCount) throw notFound("Print job");
    if (b.ok) await audit(db, { tenantId: a.tenantId, userId: r.rows[0].requested_by, action: "label.printed", entity: r.rows[0].name, details: { via: "agent" } });
    return { ok: true };
    });
  });
}
