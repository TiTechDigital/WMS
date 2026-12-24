import { createHash } from "node:crypto";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { checkOrder, type ErpOrder } from "../src/prepare.ts";
import { weekSummary } from "../src/week.ts";
import { createLink, endSession, redeemLink, SESSION_HOURS, signatureLooksRight, signedByErp, whoIs } from "./auth.ts";
import type { Store } from "./db.ts";
import type { Money } from "../src/position.ts";

export interface Config {
  store: Store;
  /** Shared with the ERP, at least 32 characters. */
  key: string;
  /** The page, as built by build.mjs. */
  page: string;
  /** Where the service is reached, e.g. "/semaforo". Empty for its own address. */
  base?: string;
  /** Only false on a developer's computer, without https. */
  secure?: boolean;
  today?: () => string;
  clock?: () => number;
  /** What Semaforo costs in a month, to put next to what it brought back. */
  priceCents?: number;
  /** True only when the contract says that a month in which it saved less than its price is not paid. */
  guarantee?: boolean;
  logger?: boolean;
}
declare module "fastify" { interface FastifyRequest { signed?: boolean } }

const KEEP_MONTHS = 24;
/** The local date in Italy: an order written at half past midnight belongs to the new day. */
const italianToday = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Rome" }).format(new Date());
export const monthsBefore = (date: string, n: number) => { const d = new Date(date + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 10); };

const text = (max: number) => ({ type: "string", minLength: 1, maxLength: max }), cents = { type: "integer", minimum: -1e12, maximum: 1e12 }, date = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };
const nullable = (s: object) => ({ anyOf: [s, { type: "null" }] });
const LINES = { type: "array", maxItems: 2000, items: { type: "object", required: ["item", "qty", "revenueCents", "costCents"], additionalProperties: false, properties: { item: text(140), qty: { type: "number", minimum: 0, maximum: 1e9 }, revenueCents: cents, costCents: cents } } };
const COMMON = { customer: text(300), lines: LINES, weightKg: nullable({ type: "number", minimum: 0, maximum: 1e7 }), chargedCents: cents, courierCents: nullable(cents), pickMinutes: nullable({ type: "number", minimum: 0, maximum: 1e5 }) };
const DRAFT = { type: "object", required: ["customer", "lines"], additionalProperties: false, properties: COMMON };
const DUES = { type: "array", maxItems: 5000, items: { type: "object", required: ["due", "cents"], additionalProperties: false, properties: { due: date, cents } } };
const MONEY = { type: "object", required: ["cashCents", "receivable", "payable", "lateDays", "outgoingsCents", "supplierDays", "stockCents"], additionalProperties: false, properties: { cashCents: cents, receivable: DUES, payable: DUES,
  lateDays: { type: "number", minimum: 0, maximum: 365 }, outgoingsCents: nullable({ ...cents, minimum: 0 }), supplierDays: nullable({ type: "number", minimum: 0, maximum: 365 }), stockCents: nullable({ ...cents, minimum: 0 }) } };
type Draft = Omit<ErpOrder, "id" | "date">;
type Stage = "written" | "refused" | "accepted" | "cancelled";
const ORDER = { type: "object", required: ["id", "customer", "date", "lines"], additionalProperties: false, properties: { id: text(140), date, ...COMMON, daysToPay: nullable({ type: "integer", minimum: 0, maximum: 5000 }), openSince: nullable(date), costMissing: { type: "boolean" }, isReturn: { type: "boolean" } } };

export function buildApp({ store, key, page, base = "", secure = true, today = italianToday, clock = Date.now, priceCents = 0, guarantee = false, logger = false }: Config): FastifyInstance {
  if (key.length < 32) throw new Error("SEMAFORO_KEY must be at least 32 characters long.");
  const app = Fastify({ logger: logger ? { redact: ["req.headers.cookie", "req.headers['x-semaforo-signature']"], serializers: { req: (r) => ({ method: r.method, url: r.url.split("?")[0] }) } } : false,
    bodyLimit: 64_000, ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });

  const live = page.replace("<html lang=\"it\"", "<html lang=\"it\" data-live");
  const hashes = (tag: string) => [...page.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => `'sha256-${createHash("sha256").update(m[1]!).digest("base64")}'`).join(" ");
  const csp = `default-src 'none'; script-src ${hashes("script")}; style-src ${hashes("style")}; img-src data:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  app.addHook("onSend", async (_req, reply) => {
    reply.headers({ "content-security-policy": csp, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "x-frame-options": "DENY", "cache-control": "no-store", "x-robots-tag": "noindex" });
  });
  app.setErrorHandler((e: { statusCode?: number; validation?: unknown; message: string }, req, reply) => {
    const status = e.statusCode && e.statusCode < 500 ? e.statusCode : 500;
    if (status === 500) req.log.error(e);
    return reply.code(status).send({ error: status === 500 ? "Errore interno" : e.validation ? `Dati non validi: ${e.message}` : e.message });
  });

  const cookieName = "semaforo";
  const session = (req: FastifyRequest) => req.headers.cookie?.split(/;\s*/).find((c) => c.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
  // Lax, not Strict: the page is opened by a click in the ERP, which may live at another address. Everything that
  // changes something is PUT or POST, and those never carry a Lax cookie when they start from another site.
  const cookie = (value: string, seconds: number) => `${cookieName}=${value}; Path=${base || "/"}; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
  const closed = (message: string) => `<!DOCTYPE html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Semaforo</title><h1>${message}</h1><p>Apri Semaforo dal tuo gestionale: nella barra di ricerca scrivi Semaforo.</p></html>`;

  app.get("/healthz", async () => ({ ok: true }));
  app.register(async (r) => {
    /** Calls from the ERP. */
    r.register(async (erp) => {
      const refused = () => Object.assign(new Error("Chiave non valida, oppure orologio del server sbagliato."), { statusCode: 401 });
      const signed = (req: FastifyRequest, body: string) => signedByErp(key, { time: req.headers["x-semaforo-time"], signature: req.headers["x-semaforo-signature"] }, req.method, req.url.slice(base.length), body);
      // The headers are looked at before the body is read, and the signature before the body is parsed: a stranger cannot make the server work.
      erp.addHook("onRequest", async (req) => { if (!signatureLooksRight(req.headers["x-semaforo-time"], req.headers["x-semaforo-signature"])) throw refused(); });
      const parse = erp.getDefaultJsonParser("error", "error");
      erp.removeAllContentTypeParsers();
      erp.addContentTypeParser("application/json", { parseAs: "string", bodyLimit: 8_000_000 }, (req, body, done) => {
        if (!signed(req, body as string)) return done(refused());
        req.signed = true;
        void parse(req, body as string, done);
      });
      erp.addHook("preValidation", async (req) => { if (!req.signed) throw refused(); });
      erp.post<{ Body: { run: number; full: boolean; last: boolean; orders: ErpOrder[]; removed: string[] } }>("/orders", { schema: { body: { type: "object", required: ["run", "full", "last", "orders", "removed"], additionalProperties: false,
        properties: { run: { type: "integer", minimum: 1 }, full: { type: "boolean" }, last: { type: "boolean" }, orders: { type: "array", maxItems: 1000, items: ORDER }, removed: { type: "array", maxItems: 10_000, items: text(140) } } } } }, async (req) => {
        const { run, full, last, orders, removed } = req.body;
        store.saveOrders(orders, removed, run);
        let dropped = 0;
        if (last) {
          if (full) dropped = store.dropUnseen(run);
          store.dropBefore(monthsBefore(today(), KEEP_MONTHS));
          store.meta.set("lastSync", new Date().toISOString());
        }
        return { saved: orders.length, dropped, total: store.count() };
      });
      const judge = (order: Draft, detail: boolean, missing: string[] = []) => { const now = today(); return checkOrder({ id: "", date: now, ...order }, store.ordersOf(order.customer, monthsBefore(now, 12)), store.settings(), now, detail, missing); };
      erp.post<{ Body: { order: Draft; detail: boolean; missing: string[] } }>("/check", { schema: { body: { type: "object", required: ["order", "detail", "missing"], additionalProperties: false,
        properties: { order: DRAFT, detail: { type: "boolean" }, missing: { type: "array", maxItems: 2000, items: text(140) } } } } }, async (req) => {
        const { result: _, ...answer } = judge(req.body.order, req.body.detail, req.body.missing);
        return answer;
      });
      /** What happened to an order, to know which losses were avoided. Both versions are judged at the moment it is confirmed, with the same
       * costs, so a new tariff in between counts for nothing. */
      erp.post<{ Body: { ref: string; from: string[]; stage: Stage; order: Draft | null } }>("/decision", { schema: { body: { type: "object", required: ["ref", "from", "stage", "order"], additionalProperties: false,
        properties: { ref: text(140), from: { type: "array", maxItems: 50, items: text(140) }, stage: { enum: ["written", "refused", "accepted", "cancelled"] }, order: nullable(DRAFT) } } } }, async (req) => {
        const { ref, from, stage, order } = req.body;
        if (stage === "cancelled" || !order) store.forget(ref);
        else if (stage !== "accepted") store.written(ref, from, order, stage === "refused", clock());
        else {
          const first = store.firstVersion<Draft>(ref, clock());
          if (first) store.accepted(ref, today(), judge(first, true).result, judge(order, true).result); else store.nothingToCompare(ref);
        }
        return { ok: true };
      });
      /** Figures from the other programs. Each arrives when it can: one that is missing leaves the last one as it was. */
      erp.post<{ Body: { hourCents?: number | null; weekHours?: number | null; money?: Money | null } }>("/facts", { schema: { body: { type: "object", minProperties: 1, additionalProperties: false, properties: {
        hourCents: nullable({ type: "integer", minimum: 100, maximum: 50_000 }), weekHours: nullable({ type: "number", minimum: 0, maximum: 100_000 }), money: nullable(MONEY) } } } }, async (req) => {
        for (const [k, v] of Object.entries(req.body)) store.meta.set(k, v);
        return { ok: true };
      });
      erp.post("/week", async () => {
        const now = today();
        return { summary: weekSummary(store.orders(monthsBefore(now, 12)), store.settings(), now, store.avoided().find((r) => r.month === now.slice(0, 7))?.cents ?? 0) };
      });
      erp.post<{ Body: { name: string } }>("/link", { schema: { body: { type: "object", required: ["name"], additionalProperties: false, properties: { name: text(140) } } } }, async (req) => ({ token: createLink(store, req.body.name) }));
      erp.post("/status", async () => ({ orders: store.count(), lastSync: store.meta.get("lastSync") }));
    }, { prefix: "/erp" });

    r.get<{ Querystring: { t?: string } }>("/enter", async (req, reply) => {
      const opened = typeof req.query.t === "string" ? redeemLink(store, req.query.t) : null;
      if (!opened) return reply.code(401).type("text/html; charset=utf-8").send(closed("Questo collegamento è scaduto"));
      return reply.header("set-cookie", cookie(opened, SESSION_HOURS * 3600)).redirect(`${base}/`, 303);
    });
    r.get("/", async (req, reply) => {
      if (base && req.url.split("?")[0] === base) return reply.redirect(`${base}/`, 308); // the page loads its data from an address relative to its own
      reply.type("text/html; charset=utf-8");
      return whoIs(store, session(req)) ? live : reply.code(401).send(closed("Semaforo è chiuso"));
    });

    /** Calls from the page. */
    r.register(async (api) => {
      api.addHook("onRequest", async (req, reply) => { if (!whoIs(store, session(req))) return reply.code(401).send({ error: "Riapri Semaforo dal gestionale." }); });
      api.get("/data", async (req) => ({ name: whoIs(store, session(req)), today: today(), lastSync: store.meta.get("lastSync"), settings: store.settings(), hourCents: store.meta.get("hourCents"), facts: { weekHours: store.meta.get("weekHours"), money: store.meta.get("money") }, avoided: store.avoided(), priceCents, guarantee, orders: store.orders(monthsBefore(today(), KEEP_MONTHS)) }));
      // JSON only: a form on another site cannot send it, and the cookie does not travel from other sites anyway.
      api.put("/settings", { schema: { body: { type: "object" } } }, async (req) => store.saveSettings(req.body));
      api.post("/leave", async (req, reply) => { endSession(store, session(req)); return reply.header("set-cookie", cookie("", 0)).send({ ok: true }); });
    }, { prefix: "/api" });
  }, { prefix: base });
  return app;
}
