# API proxy and rate-limit security (H1)

**Status:** TESTED locally (API unit tests, middleware unit tests, real browser tests through a local Next server with enforcement on). **Not verified on Vercel/Render.** The hop-count interim (`TRUST_PROXY`) is kept only as a fallback when no edge secret is configured.

**Original risk.** `TRUST_PROXY=1` trusted every forwarding header, so the sign-in and request limits could be evaded by forging `X-Forwarded-For` (also by calling the public API host directly).

**Design (implemented).**
- `src/middleware.ts` (Next 15.5 middleware, matcher `/api/:path*`) removes every forwarding/identity header from the incoming request (`x-forwarded-*`, `forwarded`, `x-real-ip`, `true-client-ip`, `cf-connecting-ip`, `x-client-ip`, `x-stokka-client-ip`, `x-stokka-edge`, `x-vercel-*`) and adds `x-stokka-edge: <secret>` and, on Vercel only, `x-stokka-client-ip: <address Vercel recorded>`. The secret is `EDGE_SECRET` (server-only; never `NEXT_PUBLIC_`).
- `apps/api/src/edge.ts` + hooks in `app.ts`: with `EDGE_SECRETS` set, forwarding headers are never trusted (Fastify `trustProxy` off). The client address is the supplied one only if the secret verifies (constant-time, SHA-256 digests) and the value is a valid IP; otherwise the TCP peer. Rate limits use that validated address (`req.clientIp`). No hop counting.
- `EDGE_ENFORCE=1`: every route except `/health` and `/ping` returns `403 edge_required` for a request that did not come through the edge. Off by default so the rollout can begin with the secret alone.
- Rotation: `EDGE_SECRETS` accepts two secrets (current, next). Procedure: (1) API accepts `old,new`; (2) set Vercel `EDGE_SECRET_NEXT=new`, redeploy; (3) API `EDGE_SECRETS=new`, Vercel `EDGE_SECRET=new`, remove `EDGE_SECRET_NEXT`.
- Compatibility checked in the installed Next (15.5.29): middleware request-header overrides are applied to the request before the config `rewrites` proxy it (`resolve-routes.js`), and the real browser suite passes through exactly this path.

**Files changed.** `apps/api/src/edge.ts` (new), `config.ts`, `app.ts`, `plugins/auth.ts`, `src/middleware.ts` (new), `playwright.api.config.ts`, `e2e-api/helpers.ts`, `e2e-api/agent.spec.ts`, `e2e-api/edge.spec.ts` (new), tests below.

**Tests (actual).** `apps/api/test/edge.test.ts` (parsing; forged `x-forwarded-for`, `true-client-ip`, `x-real-ip`, `x-stokka-client-ip`, `cf-connecting-ip`, `forwarded` do not escape the throttle; wrong secret ignored; valid secret gives each client its own allowance; rotation with two and with a retired secret; direct access refused under enforcement while `/ping`, `/health` and the edge path work; enforcement off by default; diagnostics never reveal the secret): all passing. `tests/unit/edge-headers.test.ts` (5): callers' headers removed, only the configured secret sent, no address passed off Vercel. `e2e-api/edge.spec.ts`: direct API host refused (with and without forged headers), the same app works through the web app, forged headers sent from a browser do not reach the API. Full `e2e-api` suite (53 tests) passes with `EDGE_ENFORCE=1`, including the real print-agent program connecting through the web app.
- A bug found by these tests and fixed: the first middleware version trusted `x-real-ip` as "the platform's address" everywhere, so on a non-Vercel host a forged `x-real-ip` reached the API. The address is now passed on only when `VERCEL` is set.

**Remaining limits.**
- Depends on Vercel overwriting `x-vercel-forwarded-for`/`x-real-ip`/`x-forwarded-for` with the real client address (documented Vercel behaviour; not re-verified here). **Verify on a Vercel preview before enabling enforcement:** call `/api/diagnostics/client-ip` as Admin with forged headers and confirm `viaEdge: true` and your real address.
- `/api` is the only door: **print agents must use `https://<web-app>/api` as their server URL**, not the Render address, once enforcement is on. Existing agents configured with the Render address will stop until reconfigured. External callers of the API (webhooks into `/automation/inbound/*`) also have to use the web address.
- The edge secret protects the API against direct calls; it is not a replacement for authentication.
- Long-lived `/events` streaming through Vercel's proxy was not measured.

**Deployment.** (1) Generate two random secrets of 32+ characters outside the repository. (2) Render: `EDGE_SECRETS=<secret>`; Vercel: `EDGE_SECRET=<secret>` (Production, server-side only); deploy both. (3) Check `/api/diagnostics/client-ip`. (4) Move print agents to the web address. (5) Render: `EDGE_ENFORCE=1`. (6) Remove `TRUST_PROXY` once enforcement is stable.

**Rollback.** Unset `EDGE_ENFORCE` (direct access allowed again), then `EDGE_SECRETS` (back to the hop-count behaviour). The middleware is harmless without a secret.
