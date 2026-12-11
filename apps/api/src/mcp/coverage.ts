/**
 * Which routes of the app are NOT tools, and why. A route is either a tool (tools.ts), deliberately left out (EXCLUDED), or still to be written (PENDING in coverage-pending.ts).
 * test/mcp-coverage.test.ts fails when a new route is added without being one of the three, so coverage cannot drift unnoticed.
 */
export interface Exclusion { match: (method: string, path: string) => boolean; reason: string }
const starts = (...p: string[]) => (_m: string, path: string) => p.some((x) => path === x || path.startsWith(x.endsWith("/") ? x : x + "/"));
const exact = (...r: string[]) => (m: string, path: string) => r.includes(`${m} ${path}`);

export const EXCLUDED: Exclusion[] = [
  { match: exact("POST /auth/login", "POST /auth/logout", "POST /auth/forgot", "POST /auth/reset", "POST /admin/test-email"), reason: "Signing in and out is done by the connector's own sign-in, not by a tool." },
  { match: starts("/auth/mfa", "/users/:id/mfa-reset"), reason: "Second-factor secrets and recovery codes must never pass through a chat. Done in the app." },
  { match: starts("/auth/companies"), reason: "Switching or linking companies changes whose data a session sees. A connector is tied to one company when it is approved." },
  { match: starts("/portal"), reason: "Customer-portal logins only; a connector cannot be approved by a portal login." },
  { match: starts("/public"), reason: "Public pages with no sign-in: nothing to act as." },
  { match: starts("/agent", "/devices/enroll", "/devices/heartbeat"), reason: "Authenticated by a device key, not by a person." },
  { match: starts("/v1"), reason: "The public API, authenticated by API keys." },
  { match: starts("/platform"), reason: "Operator-only screens of the platform owner." },
  { match: starts("/ai"), reason: "Stokka's own assistant: with Claude connected, Claude is the assistant." },
  { match: exact("GET /sync", "GET /events", "GET /health", "GET /ping"), reason: "Plumbing of the web app (page loading, live updates, uptime checks)." },
  { match: exact("POST /api-keys", "POST /devices/:id/enrollment", "POST /users", "POST /users/:id/invite"),
    reason: "Creates a secret or an account (API key, enrolment code, invitation). Left out until the owner decides whether these may be done from a chat." },
];

export const excludedReason = (method: string, path: string) => EXCLUDED.find((e) => e.match(method, path))?.reason;
