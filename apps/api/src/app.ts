import { randomBytes } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { ZodError } from "zod";
import type { Db } from "./db.js";
import { config } from "./config.js";
import { createHub } from "./realtime.js";
import { hitShared } from "./rate-limit-shared.js";
import { localeOf, translate } from "./i18n.js";
import { deviceRoutes } from "./routes/devices.js";
import { printDesignRoutes } from "./routes/print-designs.js";
import { publicApiRoutes } from "./routes/public-api.js";
import { apiKeyRoutes } from "./routes/api-keys.js";
import { ediRoutes } from "./routes/edi.js";
import { runEdiTransports, type TransportDeps } from "./services/edi-transport.js";
import { HttpError } from "./errors.js";
import { resolveEdge } from "./edge.js";
import { authPlugin } from "./plugins/auth.js";
import { automationRoutes } from "./routes/automation.js";
import { workflowRoutes } from "./routes/workflows.js";
import { reportRoutes } from "./routes/reports.js";
import { clientRoutes } from "./routes/clients.js";
import { portalRoutes } from "./routes/portal.js";
import { trackingRoutes } from "./routes/tracking.js";
import { catchUpSnapshots } from "./services/reporting.js";
import { dispatchDue, type Post } from "./services/automation.js";
import { authRoutes } from "./routes/auth.js";
import { stockRoutes } from "./routes/stock.js";
import { inboundRoutes } from "./routes/inbound.js";
import { titechErpRoutes } from "./routes/titecherp.js";
import { orderRoutes } from "./routes/orders.js";
import { moveRoutes } from "./routes/moves.js";
import { adjustmentRoutes } from "./routes/adjustments.js";
import { returnRoutes } from "./routes/returns.js";
import { transferOrderRoutes } from "./routes/transfer-orders.js";
import { siteTransferRoutes } from "./routes/site-transfers.js";
import { networkRoutes } from "./routes/network.js";
import { companyRoutes } from "./routes/companies.js";
import { rmaRoutes } from "./routes/rma.js";
import { countRoutes } from "./routes/counts.js";
import { shipmentRoutes } from "./routes/shipments.js";
import { carrierRoutes } from "./routes/carriers.js";
import { platformRoutes } from "./routes/platform.js";
import { channelRoutes } from "./routes/channels.js";
import { createChannelService } from "./channels/service.js";
import { createCarrierService, type CarrierOptions } from "./carriers/service.js";
import { dockQualityRoutes } from "./routes/dock-quality.js";
import { serialKitRoutes } from "./routes/serials-kits.js";
import { billingRoutes } from "./routes/billing.js";
import { documentRoutes } from "./routes/documents.js";
import { catalogRoutes } from "./routes/catalog.js";
import { lpnRoutes } from "./routes/lpns.js";
import { layoutRoutes } from "./routes/layout.js";
import { userRoutes } from "./routes/users.js";
import { pickTaskRoutes } from "./routes/pick-tasks.js";
import { pickWaveRoutes } from "./routes/pick-waves.js";
import { crossDockRoutes } from "./routes/crossdock.js";
import { dockYardRoutes } from "./routes/dock-yard.js";
import { dockAlertsAll } from "./services/dock.js";
import { slottingRoutes } from "./routes/slotting.js";
import { requireAuth, requirePermission } from "./plugins/auth.js";
import { sealAudit, verifyAudit } from "./services/audit-seal.js";
import { mfaRoutes, type MfaOptions } from "./routes/mfa.js";
import { aiRoutes } from "./routes/ai.js";
import { oauthRoutes } from "./mcp/oauth.js";
import { mcpRoutes } from "./mcp/server.js";
import { createGroqProvider } from "./ai/groq.js";
import { createMockProvider } from "./ai/scripted-provider.js";
import type { LlmProvider } from "./ai/types.js";

const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS ?? "http://localhost:3000,http://localhost:3100").split(","));

export interface AppOptions { mfa?: MfaOptions; carriers?: CarrierOptions; platformReviewers?: string[]; edgeSecrets?: string[]; edgeEnforce?: boolean; logger?: boolean; logStream?: { write(line: string): void }; loginsPerIp?: number; requestsPerMinute?: number; databaseUrl?: string; trustProxy?: false | number | string[]; aiProvider?: LlmProvider; aiMessagesPerMinute?: number; aiSleep?: (ms: number) => Promise<void>; printerSend?: (host: string, port: number, data: string) => Promise<void>; printPolicy?: import("./net-policy.js").PrintPolicy; automationWorker?: boolean; channelWorker?: boolean; dockWorker?: boolean; ediWorker?: boolean; ediDeps?: TransportDeps; channelLookup?: (host: string) => Promise<string[]>; snapshotWorker?: boolean; auditSealWorker?: boolean; automationPost?: Post; automationLookup?: (host: string) => Promise<string[]> }

/**
 * Fastify refuses to count hops on its own (it fails closed), so a hop count becomes an explicit rule here:
 * the TCP peer and the next N-1 entries from the right are our own proxies; the first entry beyond them is the client.
 * This is only sound when every request really arrives through those N proxies (the app is not reachable directly).
 */
export function toFastifyTrust(t: false | number | string[]): boolean | string[] | ((addr: string, i: number) => boolean) {
  if (t === false) return false;
  if (typeof t === "number") return (_addr: string, i: number) => i < t;
  return t;
}
const describeTrust = (t: false | number | string[]) => (t === false ? "nothing" : typeof t === "number" ? `${t} hop(s)` : `addresses: ${t.join(", ")}`);

export function buildApp(db: Db, opts: AppOptions = {}): FastifyInstance {
  const app = Fastify({
    bodyLimit: 1_000_000, // With edge secrets configured, forwarding headers are never trusted at all (see edge.ts); the older hop-count setting applies only without them.
    trustProxy: (opts.edgeSecrets ?? config.edgeSecrets).length ? false : toFastifyTrust(opts.trustProxy ?? config.trustProxy),
    // "//auth/login" (a trailing slash in the proxy address) is the same route as "/auth/login".
    rewriteUrl: (req) => (req.url ?? "/").replace(/^\/{2,}/, "/"),
    // Never log credentials or session cookies.
    logger: opts.logger ? { redact: ["req.headers.cookie", "req.headers.authorization", "res.headers['set-cookie']"], ...(opts.logStream ? { stream: opts.logStream } : {}) } : false,
  });
  app.register(cookie);
  const hub = createHub(db, opts.databaseUrl ?? config.databaseUrl);
  app.addHook("onReady", async () => { await hub.start().catch((e) => app.log.error(e, "realtime unavailable")); });
  // Sends queued automation events (conveyors, robots, pick-to-light) every few seconds. Off in tests, which drive it by hand.
  let sender: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => { if (opts.automationWorker) sender = setInterval(() => { dispatchDue(db).catch((e) => app.log.error(e, "automation dispatch failed")); }, 3000); });
  // Records yesterday's end-of-day stock (and any missed days) at start and then every 30 minutes; it does nothing when all days exist.
  // Brings in new orders from connected shops and sends stock back, every few minutes.
  let channelSync: { syncDue(db: Db): Promise<number> } | null = null;
  let channelTimer: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => { if (opts.channelWorker) channelTimer = setInterval(() => { channelSync?.syncDue(db).catch((e) => app.log.error(e, "channel sync failed")); }, 60 * 1000); });
  // Marks late bookings as no-shows and warns when a truck stays on site beyond its free time, once a minute.
  let dockTimer: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => { if (opts.dockWorker) dockTimer = setInterval(() => { dockAlertsAll(db, app.log).catch((e) => app.log.error(e, "dock alerts failed")); }, 60 * 1000); });
  // Collects from partners' SFTP folders and sends waiting EDI messages (SFTP, AS2) every minute.
  let ediTimer: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => { if (opts.ediWorker) ediTimer = setInterval(() => { runEdiTransports(db, opts.ediDeps, (e, m) => app.log.error(e, m)).catch((e) => app.log.error(e, "edi pass failed")); }, 60 * 1000); });
  let snapper: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => {
    if (!opts.snapshotWorker) return;
    const run = () => { catchUpSnapshots(db).catch((e) => app.log.error(e, "stock snapshot failed")); };
    setTimeout(run, 5000).unref();
    snapper = setInterval(run, 30 * 60 * 1000);
  });
  // Seals new audit rows into the tamper-evident chain every ten minutes (rows must be five minutes old first).
  let sealer: ReturnType<typeof setInterval> | null = null;
  app.addHook("onReady", async () => { if (opts.auditSealWorker) sealer = setInterval(() => { sealAudit(db).catch((e) => app.log.error(e, "audit sealing failed")); }, 10 * 60 * 1000); });
  app.addHook("onClose", async () => { if (sender) clearInterval(sender); if (channelTimer) clearInterval(channelTimer); if (dockTimer) clearInterval(dockTimer); if (ediTimer) clearInterval(ediTimer); if (snapper) clearInterval(snapper); if (sealer) clearInterval(sealer); await hub.close(); });

  // Basic hardening on every response; API answers are never cached.
  app.addHook("onSend", async (req, reply) => {
    reply.header("x-content-type-options", "nosniff").header("x-frame-options", "DENY").header("referrer-policy", "no-referrer");
    if (!reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
    if (config.secureCookies) reply.header("strict-transport-security", "max-age=31536000; includeSubDomains");
    void req;
  });

  // Throttling: a tight limit on sign-in attempts per address (spraying across accounts), a loose one on everything else.
  // Counters live in the database, so several API instances share one count.
  const loginMax = opts.loginsPerIp ?? config.loginsPerIp, generalMax = opts.requestsPerMinute ?? config.requestsPerMinute;
  // /sync reads many endpoints in-process; those internal reads carry a per-process secret no client can know, and are not counted again.
  const syncSecret = randomBytes(24).toString("hex");
  // The connector runs a tool by calling the route in-process as the signed-in person; this per-process secret lets that call past the edge check and the address throttle (it still meets every sign-in, role and second-factor check).
  const mcpSecret = randomBytes(24).toString("hex");
  const edgeSecrets = opts.edgeSecrets ?? config.edgeSecrets;
  const edgeEnforce = (opts.edgeEnforce ?? config.edgeEnforce) && edgeSecrets.length > 0;
  app.decorateRequest("clientIp", "");
  app.decorateRequest("viaEdge", false);
  app.decorateRequest("internal", false);
  // First hook: decide what to believe about where the request came from. Everything later (throttling, diagnostics) uses req.clientIp, never a header.
  app.addHook("onRequest", async (req) => {
    const e = edgeSecrets.length ? resolveEdge(req.headers, req.socket.remoteAddress ?? "unknown", edgeSecrets) : { viaEdge: false, ip: req.ip };
    req.clientIp = e.ip; req.viaEdge = e.viaEdge;
    req.internal = req.headers["x-internal-sync"] === syncSecret; // an in-process sub-request of a /sync call that was already checked
    const path = req.url.split("?")[0];
    if (edgeEnforce && !e.viaEdge && path !== "/health" && path !== "/ping" && !path.startsWith("/v1/") && path !== "/edi/as2" && req.headers["x-internal-sync"] !== syncSecret && req.headers["x-internal-mcp"] !== mcpSecret) {
      throw new HttpError(403, "edge_required", "This API is reached through the web app only.");
    }
  });
  app.addHook("onRequest", async (req, reply) => {
    if (req.url === "/health" || req.url === "/ping" || req.url === "/events" || req.headers["x-internal-sync"] === syncSecret || req.headers["x-internal-mcp"] === mcpSecret) return;
    const strict = req.method === "POST" && (req.url === "/auth/login" || req.url === "/auth/forgot" || req.url === "/auth/reset" || req.url === "/agent/enroll" || req.url === "/integrations/titecherp/pair/redeem" || req.url.startsWith("/public/dock/") && req.url.endsWith("/book") || req.url.startsWith("/public/track/") && req.url.endsWith("/subscribe"));
    // Registering connector clients is open to anyone by design (RFC 7591), so it gets its own tight, separate limit.
    const wait = req.method === "POST" && req.url === "/oauth/register" ? await hitShared(db, `oauthreg:${req.clientIp}`, config.mcpRegistrationsPer10Min, config.loginWindowMs)
      : strict ? await hitShared(db, `login:${req.clientIp}`, loginMax, config.loginWindowMs) : await hitShared(db, `ip:${req.clientIp}`, generalMax, 60_000);
    if (wait) { reply.header("retry-after", String(wait)); throw new HttpError(429, "rate_limited", `Too many requests. Try again in ${wait} seconds.`); }
  });

  // Tell other browsers of this company that data changed (after any successful write).
  app.addHook("onResponse", async (req, reply) => {
    if (req.method !== "GET" && req.method !== "HEAD" && reply.statusCode < 400 && req.auth && req.url !== "/ai/chat") void hub.notify(req.auth.tenantId);
  });

  // Cross-site request protection: a browser sends Origin on state-changing requests; refuse unknown origins.
  app.addHook("onRequest", async (req) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      const origin = req.headers.origin;
      if (origin && !ALLOWED_ORIGINS.has(origin)) throw new HttpError(403, "bad_origin", "Request origin is not allowed.");
    }
  });

  app.setErrorHandler((err, req, reply) => {
    const loc = localeOf(req);
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: translate(err.message, loc) });
    if (err instanceof ZodError) return reply.code(400).send({ error: "invalid_request", message: translate("The request is not valid.", loc), issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const fe = err as { statusCode?: number; code?: string };
    if (fe.statusCode && fe.statusCode < 500) return reply.code(fe.statusCode).send({ error: fe.code ?? "bad_request", message: translate((err as Error).message, loc) });
    const pg = (err as { code?: string }).code;
    if (pg === "23505") return reply.code(409).send({ error: "conflict", message: translate("That value already exists.", loc) });
    if (pg === "42501" || pg === "23503") return reply.code(409).send({ error: "conflict", message: translate("The request conflicts with existing data.", loc) });
    app.log.error(err);
    return reply.code(500).send({ error: "internal_error", message: translate("Something went wrong.", loc) });
  });

  // Answers without touching the database, so an uptime monitor can keep a sleeping host awake without also waking (and billing) the database.
  app.get("/ping", async () => ({ ok: true }));

  app.get("/health", async () => {
    await db.query("SELECT 1");
    return { ok: true };
  });

  // Auth must be registered via a plugin scope so the hook applies to every route below.
  app.register(async (scope) => {
    authPlugin(scope, db, { mcpSecret });
    authRoutes(scope, db);
    // Admin: recomputes the audit chain of the signed-in company and reports any row or seal that no longer matches.
    scope.get("/diagnostics/audit-integrity", async (req) => {
      const u = requirePermission(req, "settings.edit");
      return verifyAudit(db, u.tenantId);
    });
    mfaRoutes(scope, db, opts.mfa);
    if (config.mcpEnabled) { oauthRoutes(scope, db); mcpRoutes(scope, db, { innerSecret: mcpSecret }); }
    // Lets an Admin see which address the server resolves for them, to verify the TRUST_PROXY setting after a deploy. Reveals only the caller's own request.
    scope.get("/diagnostics/client-ip", async (req) => {
      requirePermission(req, "settings.edit");
      return { resolvedIp: req.clientIp, viaEdge: req.viaEdge, forwardedChain: req.ips ?? [req.ip], xForwardedFor: String(req.headers["x-forwarded-for"] ?? ""), trustProxy: describeTrust(opts.trustProxy ?? config.trustProxy) };
    });
    stockRoutes(scope, db);
    inboundRoutes(scope, db);
    orderRoutes(scope, db);
    titechErpRoutes(scope, db);
    moveRoutes(scope, db);
    adjustmentRoutes(scope, db);
    returnRoutes(scope, db);
    transferOrderRoutes(scope, db);
    siteTransferRoutes(scope, db);
    networkRoutes(scope, db);
    companyRoutes(scope, db);
    rmaRoutes(scope, db);
    countRoutes(scope, db);
    const carrierService = createCarrierService(opts.carriers);
    const reviewers = opts.platformReviewers ?? (process.env.PLATFORM_REVIEWER_EMAILS ?? "").split(",");
    carrierRoutes(scope, db, carrierService, { reviewers: reviewers.map((e) => e.trim()).filter(Boolean) });
    platformRoutes(scope, db, reviewers);
    shipmentRoutes(scope, db, carrierService);
    const channelService = createChannelService(carrierService, { lookup: opts.channelLookup });
    channelRoutes(scope, db, channelService);
    channelSync = channelService;
    dockQualityRoutes(scope, db);
    serialKitRoutes(scope, db);
    billingRoutes(scope, db);
    documentRoutes(scope, db);
    catalogRoutes(scope, db);
    lpnRoutes(scope, db);
    layoutRoutes(scope, db);
    userRoutes(scope, db);
    deviceRoutes(scope, db, { send: opts.printerSend, printPolicy: opts.printPolicy });
    printDesignRoutes(scope, db);
    apiKeyRoutes(scope, db);
    ediRoutes(scope, db, opts.ediDeps);
    publicApiRoutes(scope, db);
    automationRoutes(scope, db, { post: opts.automationPost, lookup: opts.automationLookup });
    workflowRoutes(scope, db);
    reportRoutes(scope, db);
    clientRoutes(scope, db);
    portalRoutes(scope, db);
    trackingRoutes(scope, db, carrierService);
    pickTaskRoutes(scope, db);
    pickWaveRoutes(scope, db);
    crossDockRoutes(scope, db);
    dockYardRoutes(scope, db);
    slottingRoutes(scope, db);
    aiRoutes(scope, db, { provider: opts.aiProvider ?? (config.aiProvider === "mock" && process.env.NODE_ENV !== "production" ? createMockProvider() : createGroqProvider()), messagesPerMinute: opts.aiMessagesPerMinute, sleep: opts.aiSleep });

    /**
     * One round trip instead of dozens: runs every screen-loading GET for the signed-in user through the normal handlers (so permissions apply
     * exactly as for separate calls) and returns the answers by path. An endpoint the user may not read comes back as null.
     */
    scope.get("/sync", async (req) => {
      requireAuth(req);
      const headers = { cookie: req.headers.cookie ?? "", "x-internal-sync": syncSecret };
      const one = async (url: string) => {
        const r = await app.inject({ method: "GET", url, headers });
        return r.statusCode === 200 ? (r.json() as unknown) : null;
      };
      const responses: Record<string, unknown> = {};
      const global = ["/sites", "/products", "/kits", "/rules", "/billing/rate-card", "/invoices", "/master/supplier", "/master/customer", "/master/employee"];
      await Promise.all(global.map(async (p) => { responses[p] = await one(p); }));
      const sites = ((responses["/sites"] as { sites?: { id: string }[] } | null)?.sites ?? []);
      const perSite = ["inventory", "locations", "ledger?limit=200", "orders", "inbound", "transfer-orders", "adjustments", "rma", "counts", "shipments", "dock-appointments", "inspections", "serials", "kit-builds", "documents", "lpns", "pick-tasks"];
      const loadSiteList = async (path: string, resource: string) => {
      const first = await one(path);
      if (resource !== "orders" || !first) return first;

      type OrderPage = { orders: unknown[]; nextBefore: string | null };
      const recent = first as OrderPage;
      const orders = [...recent.orders];
      let before = recent.nextBefore;
      while (before) {
        const page = await one(`${path}?status=open&before=${encodeURIComponent(before)}`) as OrderPage | null;
        if (!page) throw new HttpError(503, "sync_unavailable", "Could not load open orders. Try again.");
        orders.push(...page.orders);
        before = page.nextBefore;
      }
      return { ...recent, orders };
    };
    await Promise.all(sites.flatMap((s) => perSite.map(async (resource) => {
      const path = `/sites/${s.id}/${resource}`;
      responses[path] = await loadSiteList(path, resource);
    })));
      return { responses };
    });

    /** Server-sent events: one open stream per browser tab; sends "change" whenever this company's data changes. */
    scope.get("/events", (req, reply) => {
      const u = requireAuth(req);
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no", "x-content-type-options": "nosniff" });
      res.write("retry: 3000\n\n");
      let pending: NodeJS.Timeout | null = null;
      const unsub = hub.subscribe(u.tenantId, () => {
        if (pending) return; // coalesce bursts into one message
        pending = setTimeout(() => { pending = null; res.write("event: change\ndata: {}\n\n"); }, 100);
      });
      const beat = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
      req.raw.on("close", () => { clearInterval(beat); if (pending) clearTimeout(pending); unsub(); });
    });
  });
  return app;
}
