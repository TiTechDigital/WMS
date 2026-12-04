import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import { ZodError } from "zod";
import type { Db } from "./db.js";
import { HttpError } from "./errors.js";
import { authPlugin } from "./plugins/auth.js";
import { authRoutes } from "./routes/auth.js";
import { stockRoutes } from "./routes/stock.js";
import { inboundRoutes } from "./routes/inbound.js";
import { orderRoutes } from "./routes/orders.js";
import { moveRoutes } from "./routes/moves.js";
import { adjustmentRoutes } from "./routes/adjustments.js";
import { returnRoutes } from "./routes/returns.js";
import { transferOrderRoutes } from "./routes/transfer-orders.js";
import { rmaRoutes } from "./routes/rma.js";
import { countRoutes } from "./routes/counts.js";

const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS ?? "http://localhost:3000,http://localhost:3100").split(","));

export function buildApp(db: Db, opts: { logger?: boolean } = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 1_000_000 });
  app.register(cookie);

  // Cross-site request protection: a browser sends Origin on state-changing requests; refuse unknown origins.
  app.addHook("onRequest", async (req) => {
    if (req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS") {
      const origin = req.headers.origin;
      if (origin && !ALLOWED_ORIGINS.has(origin)) throw new HttpError(403, "bad_origin", "Request origin is not allowed.");
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code, message: err.message });
    if (err instanceof ZodError) return reply.code(400).send({ error: "invalid_request", message: "The request is not valid.", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    const fe = err as { statusCode?: number; code?: string };
    if (fe.statusCode && fe.statusCode < 500) return reply.code(fe.statusCode).send({ error: fe.code ?? "bad_request", message: (err as Error).message });
    app.log.error(err);
    return reply.code(500).send({ error: "internal_error", message: "Something went wrong." });
  });

  app.get("/health", async () => {
    await db.query("SELECT 1");
    return { ok: true };
  });

  // Auth must be registered via a plugin scope so the hook applies to every route below.
  app.register(async (scope) => {
    authPlugin(scope, db);
    authRoutes(scope, db);
    stockRoutes(scope, db);
    inboundRoutes(scope, db);
    orderRoutes(scope, db);
    moveRoutes(scope, db);
    adjustmentRoutes(scope, db);
    returnRoutes(scope, db);
    transferOrderRoutes(scope, db);
    rmaRoutes(scope, db);
    countRoutes(scope, db);
  });
  return app;
}
