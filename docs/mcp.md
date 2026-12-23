# Stokka MCP connector (Claude)

The connector lets a person work in Stokka from Claude, **as themselves and with the rights of their own role**. It is a second way into the same app, not a separate system.
Status: built on branch `claude/stokka-mcp`, tested in the lab only. **Off by default.**

## How it works

```
Claude ──► https://wms.titechdigital.it/mcp           (Next.js adds the edge secret and forwards to the API)
             │  Authorization: Bearer <access token>
             ▼
        API  POST /mcp  ──► tool call ──► the app's own route, run in-process with the same session
```

* **Sign-in** is OAuth 2.0 (authorization code + PKCE S256, dynamic client registration, rotating refresh tokens). The person approves on `/oauth/authorize`
  (a page of the web app) while signed in to Stokka. A person with two-step sign-in must have proved a code recently.
* **An access token is an ordinary session** (a `sessions` row marked with `oauth_client_id`), valid one hour. So expiry, the idle limit, tenant isolation,
  device rules, the second-factor state and revocation (switching a person off, changing a role, deleting their sessions) all behave exactly as in the app.
* **A tool is one action of the app.** It calls the same route handler, so `requirePermission`, `requireSite`, validation, row-level security and the audit entries are the app's own.
  The tool list a person sees depends on their role; the handler still checks on every call. There is no catch-all "call any endpoint" tool.
* **Changes are marked** (`destructiveHint`), so Claude asks the person to approve each call. Every change also writes an `mcp.tool` audit row next to the route's own audit entry.
* **Actions that need a fresh second-factor code** answer "confirm with your code in Stokka, then try again". Proving the code in Stokka also refreshes that person's connector sessions.
* **Nothing moves money**: Stokka has no payment features. If one is ever added it stays out of the connector.

## Settings (API)

| Variable | Meaning | Default |
|---|---|---|
| `MCP_ENABLED` | `1` switches the connector on. Off: no `/mcp`, no `/oauth/*`, no discovery documents (404). This is also the rollback. | off |
| `MCP_PUBLIC_URL` | The public address, no trailing slash, e.g. `https://wms.titechdigital.it`. Used in the sign-in documents and the 401 hint. | — |
| `MCP_REDIRECT_HOSTS` | Hosts allowed as a sign-in return address (https). Loopback addresses are always allowed over http (Claude Code). | `claude.ai,claude.com` |
| `MCP_ACCESS_MINUTES` / `MCP_REFRESH_DAYS` | Access token and refresh token lifetime. | 60 / 30 |
| `MCP_CALLS_PER_MINUTE` | Tool calls per person per minute. | 120 |

The web app needs `API_URL` (already used for `/api/*`); `next.config.ts` forwards `/mcp`, `/oauth/token`, `/oauth/register`, `/oauth/revoke` and the `/.well-known/oauth-*` documents,
and `src/middleware.ts` adds the edge secret to them. `/oauth/authorize` is a normal page.

## Database

Migration `059_mcp_oauth.sql`: `sessions.oauth_client_id`, tables `oauth_clients`, `oauth_codes`, `oauth_refresh` (row-level security denies direct access; only narrow
`SECURITY DEFINER` functions touch them). A code works once; a refresh token works once and reusing one ends its whole family and the sessions it opened.
Take a backup before applying it in production.

**Moving to another database:** copy `oauth_clients` too. ChatGPT registers once per connection and reuses its id for good, so without that row the approval page answers "This connector request is not valid." If a row is lost anyway, the approval page still recognises an id of the shape we issue that returns to an allowed https host, and writes it back when the person approves.

## Coverage

Every route of the app is a tool, is deliberately left out, or is on the to-do list (empty today). `src/mcp/tools.ts` holds the hand-written tools; `src/mcp/tools-table.ts` names and describes the rest,
whose inputs are read from each handler's own schema by `scripts/mcp-extract.ts` into `src/mcp/tools-schemas.json` (rerun it when a route's input changes). `src/mcp/coverage.ts` lists what is left out and why.
`test/mcp-coverage.test.ts` fails when a route is added that is none of the three.

Left out on purpose: sign-in and password reset, two-step secrets and recovery codes, switching companies, the customer portal, public pages, routes called by a device key, by hardware or by the ERP server with their own key,
the public API, platform-operator screens, Stokka's own assistant, page plumbing, and anything that moves a file or image (uploads, downloads, label PDFs, CSV streams, the plan background).
Creating API keys, device enrolment codes and invitations **are** tools: the owner decided Claude may do everything a role allows except move money. Their secrets appear once in the conversation, and the app's fresh second-factor check still applies.

How the tools are tested: every tool has a valid input schema; every read tool that needs only a site runs without a server error; a Viewer sees only the tools its role allows and every other tool is refused by name;
writes reach the app's own validation. The handlers behind the tools keep their own tests.

## Reviewer sandbox company

A separate company `stokka-review` with the demo dataset (synthetic) and one account per role (`admin@`, `manager@`, `supervisor@`, `operator@`, `viewer@stokka-review.test`).
On a host with no shell, start-up creates it once: set `REVIEWER_SANDBOX_PASSWORD` (16+ characters, you choose it) and, in production, `ALLOW_REVIEWER_SANDBOX=I_UNDERSTAND_THIS_CREATES_SAMPLE_ACCOUNTS`,
then restart the API. The log says "reviewer sandbox ... created" (the password is never logged); remove both variables afterwards. If the company exists nothing changes.
With a shell: `MIGRATION_DATABASE_URL=... npm run sandbox:reviewer --prefix apps/api` prints a random password once.
Give the password to Anthropic only when a reviewer asks for access, by email, never in the submission form. Company code at sign-in: `stokka-review`.

## Before it goes live (checklist)

1. Backup, migrate, set `MCP_PUBLIC_URL`, deploy the API and the web app, then `MCP_ENABLED=1`.
2. `curl https://wms.titechdigital.it/.well-known/oauth-protected-resource` returns the resource address; `POST /mcp` without a token answers 401 with `WWW-Authenticate`.
3. Connect from Claude as a custom connector with a test company; run every tool with the MCP Inspector.
4. Re-run the security tests that touch sessions, roles and isolation on the connector path; check rate limits and the edge secret on the new paths.
5. Directory submission needs: listing text, icon, public documentation, privacy policy, support contact, a sandbox company with sample data for the reviewer.
