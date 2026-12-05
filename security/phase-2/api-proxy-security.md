# API proxy and rate-limit security (H1)

**Status:** interim fix TESTED; reviewed edge-secret design NOT STARTED.

**Interim (already on the branch).** `TRUST_PROXY` no longer means "trust everything": it is a hop count or an address list; "true/all/*" fail at start. An Admin-only `/diagnostics/client-ip` helps measure. Tests: `apps/api/test/trust-proxy.test.ts` (7 passing). This still depends on a hop count, which the brief says not to rely on.

**Planned (edge secret).** Next.js middleware on Vercel strips any incoming `x-forwarded-for`, `true-client-ip`, `x-real-ip`, `x-stokka-client-ip` and edge headers, then sets `x-stokka-client-ip` from the platform-provided client address and `x-stokka-edge` from a server-side-only secret (two accepted values for rotation). The API uses the supplied address only if the secret verifies with a constant-time comparison; otherwise it uses the TCP peer. Direct requests without a valid secret are refused on protected routes; `/health` and `/ping` stay minimal. Open compatibility check before writing it: whether middleware modified request headers are forwarded by Vercel's external rewrite to Render on the installed Next 15.5.x; this must be verified on a Vercel preview, which I cannot do here, so it needs a decision (verify in staging first).

**Tests performed (this stage):** none beyond the interim ones.
