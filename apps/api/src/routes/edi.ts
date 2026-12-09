import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { audit } from "../audit.js";
import { runAsTenant, type Db } from "../db.js";
import { conflict, HttpError, notFound } from "../errors.js";
import { requirePermission } from "../plugins/auth.js";
import { hitShared } from "../rate-limit-shared.js";
import { generateIdentity, inspectIdentity } from "../edi/as2.js";
import { openSecrets, sealSecrets } from "../edi/secrets.js";
import { ediInboundHandler, queueDesadv, type Partner } from "../services/edi.js";
import { deliverPartner, pollPartner, receiveAs2, type TransportDeps } from "../services/edi-transport.js";
import { checkEndpointUrl } from "../services/automation.js";
import type { Scope } from "../services/api-keys.js";

export { ediInboundHandler, queueDesadv };
const Id = z.string().uuid();

/** Outbound messages a partner's own system (or a middleware) collects over HTTPS. Mounted inside the key-protected /v1 scope. */
export function ediOutboxRoutes(app: FastifyInstance, db: Db, need: (req: FastifyRequest, scope: Scope) => { tenantId: string; name: string }) {
  app.get("/v1/edi/outbox", async (req) => {
    const k = need(req, "edi:read");
    const q = z.object({ status: z.enum(["pending", "sent"]).default("pending"), limit: z.coerce.number().int().min(1).max(100).default(50) }).parse(req.query);
    const rows = (await db.query(
      `SELECT m.id, p.name AS partner, m.message_type AS type, m.interchange_ref AS reference, m.order_number AS "orderNumber", m.status, m.created_at AS "createdAt", m.raw AS content
         FROM edi_messages m JOIN edi_partners p ON p.id = m.partner_id WHERE m.tenant_id = $1 AND m.direction = 'out' AND p.transport = 'api' AND m.status = $2 ORDER BY m.created_at LIMIT ${q.limit}`, [k.tenantId, q.status])).rows;
    return { data: rows };
  });
  app.post("/v1/edi/outbox/:id/ack", async (req) => {
    const k = need(req, "edi:write");
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("UPDATE edi_messages SET status = 'sent', processed_at = now() WHERE id = $1 AND tenant_id = $2 AND direction = 'out' RETURNING id", [id, k.tenantId]);
    if (!r.rowCount) throw notFound("Message");
    return { ok: true };
  });
}

const Cfg = z.object({
  host: z.string().trim().max(200).optional(), port: z.number().int().min(1).max(65535).optional(), username: z.string().trim().max(100).optional(),
  hostFingerprint: z.string().trim().max(120).optional(), inboundDir: z.string().trim().max(200).optional(), outboundDir: z.string().trim().max(200).optional(),
  url: z.string().trim().max(500).optional(), as2From: z.string().trim().max(60).optional(), as2To: z.string().trim().max(60).optional(),
  encrypt: z.boolean().optional(), allowUnsigned: z.boolean().optional(),
}).strict();
const Profile = z.object({
  version: z.enum(["D96A", "D01B"]).optional(), unit: z.string().regex(/^[A-Z0-9]{1,3}$/).optional(), echoBuyerSku: z.boolean().optional(), gtinQualifier: z.string().regex(/^[A-Z]{2}$/).optional(),
  association: z.record(z.string(), z.string().max(10)).optional(),
}).strict();
const PartnerBody = z.object({
  name: z.string().trim().min(1).max(80),
  partnerId: z.string().trim().min(1).max(35), partnerQualifier: z.string().trim().max(4).default("14"),
  ourId: z.string().trim().min(1).max(35), ourQualifier: z.string().trim().max(4).default("14"),
  siteId: Id, customer: z.string().trim().max(120).default(""),
  sendDesadv: z.boolean().default(true), sendOrdrsp: z.boolean().default(false), sendInvoic: z.boolean().default(false), sendContrl: z.boolean().default(false), active: z.boolean().default(true),
  transport: z.enum(["api", "sftp", "as2"]).default("api"), config: Cfg.default({}), profile: Profile.default({}),
  // Write-only: never returned. Omitted means "keep what is stored".
  password: z.string().max(500).optional(), privateKey: z.string().max(10_000).optional(), ourKey: z.string().max(10_000).optional(),
  partnerCert: z.string().max(20_000).nullable().optional(), ourCert: z.string().max(20_000).nullable().optional(),
}).strict();

const COLS = `p.id, p.name, p.partner_id AS "partnerId", p.partner_qualifier AS "partnerQualifier", p.our_id AS "ourId", p.our_qualifier AS "ourQualifier", p.site_id AS "siteId", p.customer,
  p.send_desadv AS "sendDesadv", p.send_ordrsp AS "sendOrdrsp", p.send_invoic AS "sendInvoic", p.send_contrl AS "sendContrl", p.active, p.transport, p.transport_config AS config, p.profile,
  p.partner_cert AS "partnerCert", p.our_cert AS "ourCert", (p.secrets_enc IS NOT NULL) AS "hasSecrets"`;

/** Settings screen: trading partners and their transports, message log, product cross-references, and a place to paste a message by hand. */
export function ediRoutes(app: FastifyInstance, db: Db, deps: TransportDeps = {}) {
  const dup = (e: unknown) => {
    const err = e as { code?: string; constraint?: string };
    if (err.code === "23505") throw conflict("duplicate", err.constraint?.includes("as2") ? "Another partner already uses that AS2 id pair." : err.constraint?.includes("partner_id") ? "Another partner already uses that id." : "A partner with that name already exists.");
    throw e;
  };
  const checkConfig = async (b: z.infer<typeof PartnerBody>) => {
    if (b.transport === "sftp") {
      const c = b.config;
      if (!c.host || !c.username) throw new HttpError(422, "sftp_incomplete", "SFTP needs a host and a user name.");
      if (!c.hostFingerprint) throw new HttpError(422, "sftp_fingerprint", "SFTP needs the server's host key fingerprint (SHA256:...), so the connection can be checked to be the right server.");
    }
    if (b.transport === "as2") {
      const c = b.config;
      if (!c.as2From || !c.as2To) throw new HttpError(422, "as2_incomplete", "AS2 needs the partner's AS2 id and ours.");
      if (c.url) { const problem = await checkEndpointUrl(c.url, deps.lookup); if (problem) throw new HttpError(422, "bad_url", problem); }
    }
  };
  /** Merges new credentials into the stored sealed ones. Fields not sent keep their value. */
  const secretsFor = (b: z.infer<typeof PartnerBody>, current: string | null) => {
    if (b.password === undefined && b.privateKey === undefined && b.ourKey === undefined) return current;
    const have = openSecrets(current);
    if (b.password !== undefined) have.password = b.password; if (b.privateKey !== undefined) have.privateKey = b.privateKey; if (b.ourKey !== undefined) have.ourKey = b.ourKey;
    for (const k of Object.keys(have)) if (!have[k]) delete have[k];
    return Object.keys(have).length ? sealSecrets(have) : null;
  };

  app.get("/edi/partners", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { partners: (await db.query(`SELECT ${COLS} FROM edi_partners p WHERE p.tenant_id = $1 ORDER BY p.name`, [u.tenantId])).rows };
  });
  app.post("/edi/partners", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = PartnerBody.parse(req.body);
    if (!u.siteIds.includes(b.siteId)) throw notFound("Site");
    await checkConfig(b);
    try {
      const id = (await db.query(
        `INSERT INTO edi_partners(tenant_id, name, partner_id, partner_qualifier, our_id, our_qualifier, site_id, customer, send_desadv, send_ordrsp, send_invoic, send_contrl, active, transport, transport_config, secrets_enc, partner_cert, our_cert, profile)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id`,
        [u.tenantId, b.name, b.partnerId, b.partnerQualifier, b.ourId, b.ourQualifier, b.siteId, b.customer, b.sendDesadv, b.sendOrdrsp, b.sendInvoic, b.sendContrl, b.active, b.transport, JSON.stringify(b.config), secretsFor(b, null), b.partnerCert ?? null, b.ourCert ?? null, JSON.stringify(b.profile)])).rows[0].id as string;
      await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.created", entity: b.name, details: { transport: b.transport } });
      return reply.code(201).send({ id });
    } catch (e) { return dup(e); }
  });
  app.put("/edi/partners/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const b = PartnerBody.parse(req.body);
    if (!u.siteIds.includes(b.siteId)) throw notFound("Site");
    const cur = (await db.query<{ secrets_enc: string | null; partner_cert: string | null; our_cert: string | null }>("SELECT secrets_enc, partner_cert, our_cert FROM edi_partners WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!cur) throw notFound("Partner");
    await checkConfig(b);
    try {
      await db.query(
        `UPDATE edi_partners SET name=$3, partner_id=$4, partner_qualifier=$5, our_id=$6, our_qualifier=$7, site_id=$8, customer=$9, send_desadv=$10, send_ordrsp=$11, send_invoic=$12, send_contrl=$13, active=$14,
           transport=$15, transport_config=$16, secrets_enc=$17, partner_cert=$18, our_cert=$19, profile=$20 WHERE id=$1 AND tenant_id=$2`,
        [id, u.tenantId, b.name, b.partnerId, b.partnerQualifier, b.ourId, b.ourQualifier, b.siteId, b.customer, b.sendDesadv, b.sendOrdrsp, b.sendInvoic, b.sendContrl, b.active, b.transport, JSON.stringify(b.config),
          secretsFor(b, cur.secrets_enc), b.partnerCert === undefined ? cur.partner_cert : b.partnerCert, b.ourCert === undefined ? cur.our_cert : b.ourCert, JSON.stringify(b.profile)]);
    } catch (e) { return dup(e); }
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.updated", entity: id });
    return { ok: true };
  });
  app.delete("/edi/partners/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    if (!(await db.query("DELETE FROM edi_partners WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rowCount) throw notFound("Partner");
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.removed", entity: id });
    return { ok: true };
  });

  /** Makes our side of an AS2 relationship: a certificate to give the partner, and the key (kept encrypted). */
  app.post("/edi/partners/:id/generate-certificate", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const cur = (await db.query<{ name: string; secrets_enc: string | null }>("SELECT name, secrets_enc FROM edi_partners WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!cur) throw notFound("Partner");
    const have = openSecrets(cur.secrets_enc);
    const id2 = await generateIdentity(`Stokka ${cur.name}`);
    have.ourKey = id2.key;
    await db.query("UPDATE edi_partners SET our_cert = $3, secrets_enc = $4 WHERE id = $1 AND tenant_id = $2", [id, u.tenantId, id2.cert, sealSecrets(have)]);
    await audit(db, { tenantId: u.tenantId, userId: u.id, action: "edi.partner.certificate_generated", entity: id });
    return { certificate: id2.cert, ...(await inspectIdentity(id2.cert)) };
  });

  /** Checks a partner's channel without sending business data: SFTP connects and lists the folders, AS2 checks the certificates and key. */
  app.post("/edi/partners/:id/test", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const p = (await db.query<Partner>("SELECT * FROM edi_partners WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!p) throw notFound("Partner");
    const checks: { name: string; ok: boolean; detail: string }[] = [];
    if (p.transport === "api") checks.push({ name: "API", ok: true, detail: "This partner uses the API: nothing to connect." });
    if (p.transport === "sftp") {
      try {
        const { connectSftp } = await import("../edi/sftp.js");
        const c = p.transport_config as Record<string, string | number>, s = openSecrets(p.secrets_enc);
        const session = await (deps.connect ?? connectSftp)({ host: String(c.host), port: Number(c.port ?? 22), username: String(c.username), password: s.password, privateKey: s.privateKey, hostFingerprint: String(c.hostFingerprint) });
        try { const n = (await session.list(String(c.inboundDir ?? "/in"))).length; checks.push({ name: "SFTP", ok: true, detail: `Connected; ${n} file(s) waiting in ${c.inboundDir ?? "/in"}.` }); } finally { await session.end(); }
      } catch (e) { checks.push({ name: "SFTP", ok: false, detail: (e as Error).message }); }
    }
    if (p.transport === "as2") {
      const s = openSecrets(p.secrets_enc);
      for (const [name, pem, key] of [["Our certificate", p.our_cert, s.ourKey], ["Partner certificate", p.partner_cert, undefined]] as const) {
        if (!pem) { checks.push({ name, ok: false, detail: "Missing." }); continue; }
        try {
          const i = await inspectIdentity(pem, key);
          const expired = new Date(i.notAfter).getTime() < Date.now();
          checks.push({ name, ok: !expired && i.keyMatches !== false, detail: `${i.subject}; expires ${i.notAfter}; SHA-256 ${i.fingerprint}${i.keyMatches === false ? "; the key does not match this certificate" : ""}${expired ? "; EXPIRED" : ""}` });
        } catch (e) { checks.push({ name, ok: false, detail: (e as Error).message }); }
      }
      if (!s.ourKey) checks.push({ name: "Our private key", ok: false, detail: "Missing." });
    }
    return { ok: checks.every((c) => c.ok), checks };
  });

  /** Collect and send now instead of waiting for the next pass. */
  app.post("/edi/partners/:id/sync", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const p = (await db.query<Partner>("SELECT * FROM edi_partners WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!p) throw notFound("Partner");
    const got = await pollPartner(db, u.tenantId, p, deps).catch((e) => { throw new HttpError(502, "poll_failed", (e as Error).message); });
    const sent = await deliverPartner(db, u.tenantId, p, deps);
    return { received: got.files, rejected: got.failed, sent };
  });

  app.get("/edi/messages", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { messages: (await db.query(
      `SELECT m.id, p.name AS partner, m.direction, m.message_type AS type, m.interchange_ref AS reference, m.status, m.order_number AS "orderNumber", COALESCE(m.error, m.last_error) AS error, m.attempts, m.created_at AS "createdAt"
         FROM edi_messages m LEFT JOIN edi_partners p ON p.id = m.partner_id WHERE m.tenant_id = $1 ORDER BY m.created_at DESC LIMIT 100`, [u.tenantId])).rows };
  });
  app.get("/edi/messages/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const m = (await db.query("SELECT id, raw, COALESCE(error, last_error) AS error FROM edi_messages WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rows[0];
    if (!m) throw notFound("Message");
    return m;
  });
  /** A message that gave up (or was refused by the partner) can be queued again. */
  app.post("/edi/messages/:id/retry", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    const r = await db.query("UPDATE edi_messages SET status = 'pending', attempts = 0, last_error = NULL, next_attempt_at = now() WHERE id = $1 AND tenant_id = $2 AND direction = 'out' AND status IN ('nacked','sent')", [id, u.tenantId]);
    if (!r.rowCount) throw conflict("not_retryable", "Only an outgoing message that failed or was refused can be sent again.");
    return { ok: true };
  });
  app.post("/edi/messages", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = z.object({ text: z.string().min(10).max(2_000_000) }).strict().parse(req.body);
    const r = await ediInboundHandler(db, u.tenantId, b.text, `upload:${u.email}`);
    return reply.code(r.duplicate ? 200 : 201).send(r);
  });

  // What a partner calls a product, and how many of ours it is.
  app.get("/edi/xrefs", async (req) => {
    const u = requirePermission(req, "settings.edit");
    return { xrefs: (await db.query(`SELECT x.id, x.partner_id AS "partnerId", pa.name AS partner, x.kind, x.code, p.sku, x.units_per AS "unitsPer" FROM edi_product_xrefs x JOIN products p ON p.id = x.product_id LEFT JOIN edi_partners pa ON pa.id = x.partner_id WHERE x.tenant_id = $1 ORDER BY x.code`, [u.tenantId])).rows };
  });
  app.post("/edi/xrefs", async (req, reply) => {
    const u = requirePermission(req, "settings.edit");
    const b = z.object({ partnerId: Id.nullable().default(null), kind: z.enum(["gtin", "buyer_sku"]), code: z.string().trim().min(1).max(35), sku: z.string().trim().min(1).max(140), unitsPer: z.number().int().min(1).max(100_000).default(1) }).strict().parse(req.body);
    const prod = (await db.query<{ id: string }>("SELECT id FROM products WHERE tenant_id = $1 AND sku = $2", [u.tenantId, b.sku])).rows[0];
    if (!prod) throw notFound("Product");
    try {
      const id = (await db.query("INSERT INTO edi_product_xrefs(tenant_id, partner_id, kind, code, product_id, units_per) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id", [u.tenantId, b.partnerId, b.kind, b.code, prod.id, b.unitsPer])).rows[0].id as string;
      return reply.code(201).send({ id });
    } catch (e) { if ((e as { code?: string }).code === "23505") throw conflict("duplicate", "That code is already mapped for this partner."); if ((e as { code?: string }).code === "23503") throw notFound("Partner"); throw e; }
  });
  app.delete("/edi/xrefs/:id", async (req) => {
    const u = requirePermission(req, "settings.edit");
    const { id } = z.object({ id: Id }).parse(req.params);
    if (!(await db.query("DELETE FROM edi_product_xrefs WHERE id = $1 AND tenant_id = $2", [id, u.tenantId])).rowCount) throw notFound("Mapping");
    return { ok: true };
  });

  // AS2 receiver. No cookie, no key: the sender is identified by AS2-From/AS2-To and proved by its signature.
  app.register(async (as2) => {
    as2.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: 10_000_000 }, (_r, body, done) => done(null, body));
    as2.post("/edi/as2", async (req, reply) => {
      const h: Record<string, string> = {};
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") h[k.toLowerCase()] = v.trim();
      const from = (h["as2-from"] ?? "").replace(/^"|"$/g, ""), to = (h["as2-to"] ?? "").replace(/^"|"$/g, "");
      if (!from || !to || !h["message-id"]) throw new HttpError(400, "as2_headers", "AS2-From, AS2-To and Message-ID are required.");
      const wait = await hitShared(db, `as2:${from}`, 120, 60_000);
      if (wait) { reply.header("retry-after", String(wait)); throw new HttpError(429, "rate_limited", "Too many AS2 messages."); }
      const found = (await db.query<{ id: string; tenant_id: string }>("SELECT * FROM auth_edi_as2($1, $2)", [from, to])).rows[0];
      if (!found) throw new HttpError(401, "as2_unknown", "Unknown AS2 partner.");
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body ?? ""));
      const out = await runAsTenant(found.tenant_id, () => receiveAs2(db, found.tenant_id, found.id, h, body, deps));
      for (const [k, v] of Object.entries(out.headers)) reply.header(k, v);
      return reply.code(out.status).send(out.body);
    });
  });
}
