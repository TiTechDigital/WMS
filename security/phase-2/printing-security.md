# Printing security (M2)

**Status:** TESTED.

**Original risk.** Direct server-to-printer TCP could reach the host's internal network from a cloud deployment; error messages exposed network details.

**Files changed.** `apps/api/src/net-policy.ts` (new), `apps/api/src/routes/devices.ts`, `apps/api/src/app.ts`, `tools/print-agent/agent.mjs`, tests `apps/api/test/print-policy.test.ts`, `devices.test.ts`.

**Solution.** Production default: no direct printing (`409 server_printing_disabled`); labels go to the authenticated print agent's queue. Opt-in (`ALLOW_SERVER_PRINTING=1`) requires `SERVER_PRINTER_CIDRS` (no wider than /8) and ports from `SERVER_PRINTER_PORTS` (default 9100, 6101). Operators can only name a registered printer id, never an address; printer addresses are canonical RFC 1918 IPv4 literals (no names, no DNS, no redirects). A failed direct print returns a generic `502 printer_unreachable`; the reason code goes to the log and to an audit entry (`label.print_failed`) without the label text; refused attempts (`label.print_refused`) and agent-queued labels (`label.queued`) are audited. Label size capped at 100,000 characters. The agent refuses non-printer ports and non-private addresses.

**Tests (actual).** `print-policy.test.ts` and `devices.test.ts`: 40+ cases passing, including 29 forbidden addresses, production blocking, agent queuing, port and network allow-lists (a probe of port 5432 or 6379 is refused with nothing sent), generic error text without host/port/errno, audit without payload, oversize rejection.

**Limits.** Physical printers not tested. A registered agent may print to any private address on its own network on permitted ports. An Admin can register any private printer address; the allow-list matters only when direct printing is enabled.

**Deployment.** Install and register an agent wherever the cloud server printed directly. **Rollback.** Revert the commit, or set `ALLOW_SERVER_PRINTING=1` with `SERVER_PRINTER_CIDRS`.
