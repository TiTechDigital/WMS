# Stokka

Frontend foundation for a next-generation warehouse management system: an enterprise SaaS UI for distribution centers, 3PLs and manufacturing warehouses.

This phase covers the visual identity, navigation, all main modules, interactive workflows and realistic seeded data. The app runs in two modes: a browser-only demo on a client-side store, and a real mode against the Fastify API in `apps/api` (Postgres), switched with `NEXT_PUBLIC_API_MODE=1`.

## Getting started

```bash
npm install
npm run dev        # http://localhost:3000  → redirects to /dashboard
npm run build      # production build (all routes prerender statically)
npm run typecheck
npm run lint
npm test           # unit tests (Vitest)
npm run test:e2e   # end-to-end + accessibility tests (Playwright, runs against the production build)
npm run verify     # all of the above, in order
```

## Stack

Next.js 15 (App Router) · TypeScript · Tailwind CSS · shadcn/ui-style components on Radix primitives · Lucide icons · Recharts · TanStack Table v8 · Sonner toasts · Geist fonts.

## Modules

| Section | Route | Highlights |
|---|---|---|
| Overview | `/dashboard` | 6 KPIs, inventory movement, in vs out, category distribution, fulfilment, capacity by zone, pending inbound, orders awaiting pick, low stock with one-click replenishment, activity feed, workforce on shift |
| | `/analytics` | Turnover, accuracy, fulfilment rate, pick time, utilization and volume, with date range, interval and previous-period comparison |
| Operations | `/inventory` | Searchable, sortable, faceted table; status chips; product drawer (locations, network stock, details, history); bulk cycle counts; CSV export |
| | `/products` | Table and grid views; add/edit form with validation, image upload, SKU and EAN-13 generation; duplicate and discontinue |
| | `/locations` | Interactive floor plan for small and very large warehouses (up to thousands of racks): start from a template, draw zones, racks, walls, doors and columns, repeat a rack into back-to-back rows, select and align groups, trace over a building picture, shade by occupancy or picking activity, minimap, zoom to a zone, SKU locate; location list; block or activate |
| | `/inbound` | Expected → Arrived → Receiving → QC → Putaway → Completed pipeline; line-level receiving with discrepancies; new ASN; completed receipts post stock to inventory |
| | `/outbound` | New → Allocated → Picking → Packing → Ready → Shipped pipeline; wave release; carrier cut-offs with manifest close |
| | `/picking` | RF-style pick console (scan location, then item), short pick and skip; pack station with item verification and carton selection |
| | `/cycle-counts` | Blind counts by zone; counted quantities are hidden from the counter; variances go to review; approval posts adjustments and corrects stock; recount and cancel |
| | `/returns` | RMA flow: request against shipped orders (30-day window, no double-returns), authorize or reject, receive with a disposition per line (restock, quarantine, scrap); only restocked units return to inventory |
| | `/transfers`, `/adjustments` | Create, dispatch and complete transfers (stock actually moves); adjustments with approval workflow |
| | `/lpns` | License plates (move, split, merge with no lot mixing), stock holds, expiry quarantine |
| | `/planning`, `/labor`, `/rules` | Wave proposals, replenishment, slotting, backorder split; task assignment; editable allocation, wave, putaway and alert rules |
| | `/shipping` | Cartonization, sample-rate shopping, labels (Code 128 on screen, ZPL download), packing slips, carrier manifests, BOL, void |
| | `/dock`, `/quality`, `/kitting` | Door appointments with conflict checks and cross-dock matching; sampling inspections and damage reports that hold stock; kit builds that consume components |
| | `/ledger` | Every on-hand change with its cause, filterable, plus a case/pallet/unit converter |
| | `/documents` | Upload proof of delivery, certificates and photos (type and size checked), link to an order or receipt, download, delete |
| | `/traceability`, `/serials` | Trace a lot from receipt to stock to customer, recall it (quarantine) and export affected orders; register serial numbers against stock on hand and follow each unit through ship, return and scrap |
| | `/simulation` | Try different allocation, wave and replenishment rules on today's open orders and stock, side by side with the current rules, before applying anything |
| System | `/insights`, `/billing`, `/import` | Threshold alerts and shelf-life value; rate card and customer invoices; CSV product import with a checked preview |
| Management | `/orders`, `/suppliers`, `/customers`, `/employees` | Order management with drawer and new-order entry; partner and workforce directories with detail drawers and add dialogs |
| System | `/reports`, `/activity`, `/settings` | Reports that generate real CSVs from live data, plus scheduling; full audit log; organization, sites, roles, notifications, integrations and profile settings |

Also: **order changes** before picking (quantities, releasing reserved stock), a **display time zone** setting, directed **putaway suggestions** in the inbound drawer (compatible location type, existing-SKU consolidation, same zone, tightest fit), **camera barcode scanning** and **hands-free voice picking** (browser speech recognition; Chrome and Android) in the pick console, a **route optimiser** for pick sequences, customisable Insights widgets, **sign-in with roles**, and an installable **PWA** with an offline fallback.

Global features: site switcher (Atlanta, Dallas, Reno; all data is scoped per site), command palette (`⌘K`, also accepts scanner input), notifications panel, user menu, keyboard shortcuts (`?`, `[`, `g d`, `g i`, …), collapsible sidebar, and a responsive layout down to phone width.

## Architecture

```
src/
  app/(app)/<module>/page.tsx   thin server pages (metadata) that render a module view
  components/
    ui/                         design-system primitives (button, dialog, sheet, tabs, select…)
    layout/                     app shell: sidebar, topbar, command palette, notifications
    data-table/                 generic TanStack table: search, facets, sort, paging, selection, export
    charts/                     chart kit (validated palette, tooltip, legend), trend and sparkline charts
    shared/                     page header, KPI card, stage flow, date range picker, SKU picker…
    modules/<module>/           feature views, drawers and dialogs
  data/                         deterministic seeded mock data (products, locations, orders…)
  store/wms-store.tsx           client store and domain actions (receive, pick, approve, transfer…)
  types/                        domain model
  lib/                          formatting, status maps, navigation, metrics, CSV
  hooks/                        local storage, hotkeys, URL query flags
```

### Demo store and the API

The browser-only demo runs on the client store below. In server mode the same screens call the API through `src/lib/api-client.ts`; the original migration plan (in Italian) is [`docs/BACKEND_PLAN.md`](docs/BACKEND_PLAN.md) and is partly historical.


- **All mutations go through store actions** (`useWms().actions.*`). Pages never edit data directly. To connect an API, keep the action signatures and implement them with fetch, server actions or React Query mutations.
- **Reads are already scoped**: `useWms()` exposes site-filtered collections. These can become query hooks per module, one module at a time.
- **The seed data is deterministic** (seeded PRNG plus a fixed reference time in `lib/constants.ts`), so server and client renders match. When live data arrives, replace `REFERENCE_NOW` with the real clock.
- **The domain types in `src/types`** map directly to future database tables and API DTOs.
- **Barcode scanning**: the pick console and command palette already handle keyboard-wedge scanner input (scan then Enter), so hardware scanners work without extra integration. A scan with no field in focus opens the search with the code. To try it without a scanner, use the **Scanner simulator** button in the top bar: it types a code like a scanner does, into the focused field or onto the page.

## Stokka AI

An assistant panel on every screen (button bottom-right, `⌘J`), backed by Groq. It answers questions about stock, orders, movements and planning by calling read-only tools that respect the person's company, sites, role and visible screens, shows which records an answer came from, and keeps advice visually separate from facts. It can *prepare* a stock transfer, replenishment or purchase-order draft; nothing changes until the person sends it on and an Admin approves it (an Admin's own request needs only their confirmation), and every step is audited. Off by default per company (Admin switch); needs `GROQ_API_KEY` on the API. Details in `docs/OPERATIONS.md`. Covered by API tests (`apps/api/test/ai-*.test.ts`), unit tests and browser tests with a scripted model.

## Roles and permissions

Five roles: Viewer, Operator, Supervisor, Manager, Admin. The rules live in one table (`src/lib/domain/permissions.ts`: permission → minimum role) shared by the web app and the API.

- **In server mode the API is the control.** Every route checks the signed-in person's role, company and sites on the server; the browser only hides or disables what the role cannot do. Changing the role in the browser changes nothing on the server.
- **Separation of duties:** nobody can approve their own stock adjustment or sign off a cycle count they counted; the server and database constraints both enforce it.
- **In the browser-only demo** (no server) the role is a local setting and the store refuses actions by role; that mode is for demonstration and is **not** a security boundary.

## Security overview

- **Architecture:** a Next.js 15 / React 19 frontend (Vercel) talks to a Fastify 5 API (`apps/api`, Node 22) over same-origin `/api` calls that the frontend proxies to the API; the API stores data in PostgreSQL. The frontend never talks to the database.
- **Authentication:** passwords hashed with scrypt; httpOnly session cookies (only a hash of the token is stored); account lock after repeated failures; throttling per client address; password reset and invitations by single-use, expiring email links; origin check on requests that change data.
- **Client address and throttling:** the API trusts forwarding headers only as configured by `TRUST_PROXY` (a hop count or a list of proxy addresses, never "everything"); see `docs/OPERATIONS.md`.
- **Authorisation:** role checks on the server for every route; separation-of-duties rules; configurable workflow rules (require a role, block) applied inside transactions.
- **Tenant isolation:** every row carries a `tenant_id`, every query is scoped by it, and a site outside the person's assignment answers 404. Customer-portal logins (a client of a 3PL warehouse) are deny-by-default: they reach only `/portal/*`, sign-in and health.
- **Data integrity:** the stock ledger and the audit log are append-only (database triggers).
- **Handheld devices:** a device enrols once with a short-lived single-use code and then holds its own key; the server refuses a switched-off device and can require enrolled devices for handheld writes. Offline data on a handheld is a browser copy, deleted on sign-out; use device lock or MDM on shared terminals.
- **Printing:** the recommended path is the **print agent** (`tools/print-agent`) inside the warehouse network: it makes outgoing connections only and fetches labels from the server. The API does not open connections to printers itself in production unless an operator explicitly enables and restricts it (`docs/OPERATIONS.md`). Printer addresses are plain private IPv4 literals; names and special addresses are refused.
- **Web security headers:** a Content-Security-Policy, HSTS, `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options` and `Permissions-Policy` on every page (`next.config.ts`). `script-src` still allows inline scripts, a known trade-off documented in `security/phase-2-immediate-fixes.md`.
- **Exports:** CSV exports neutralise spreadsheet formulas (`src/lib/csv-safe.ts`).
- **Security tests:** API tests for authentication, tenant isolation, roles, device enforcement, trusted-proxy handling, print policy, seeding policy and portal limits; unit tests for CSV safety; browser tests that load the main screens under the policy and fail on any violation. Automated scanning (dependency audit, secret scan, static analysis, SBOM) runs in CI; see `security/scans/README.md`.
- **Not claimed:** no penetration test, certification or compliance attestation has been done. The security work is tracked in `security/`.

## Testing

| Layer | What it covers | Where |
|---|---|---|
| Unit (Vitest) | Pure domain logic (cycle counts, returns, putaway, permissions, scanner loop) and every stock-moving store action: receive, transfer, adjust, pick, count, return, site scoping, role enforcement | `tests/unit` |
| End to end (Playwright) | Sign-in and redirects, every page renders with no console errors, **axe WCAG 2.2 AA scan of every page**, no horizontal overflow at 375px, full workflows (count with variance, return and restock, putaway, picking), role restrictions, camera scanning with a fake camera, offline banner, service-worker offline fallback | `e2e` |

The e2e suite runs against `next start`, because the service worker is production-only. Tests were checked to fail when the behaviour they guard is broken, not just to pass.

Running the axe scan found real defects that the earlier manual audit had missed (unnamed selects and progress bars, invalid `aria-controls` on tabs, label-in-name mismatches, a contrast failure). They are fixed, and the scan now guards against regressions.

## Offline and install

`public/sw.js` caches static assets and visited pages and serves `public/offline.html` for pages never visited. The app shows an offline banner when the connection drops. With a server, the handheld screens (below) keep a **write queue** on the device: safe writes are stored while offline and replayed in order when the network returns. Other screens still need a connection.

## Handheld mode (`/handheld`)

A compact, big-target screen for RF-style work on a phone or rugged Android device. Menu: **Receive, Putaway, Move, Pick, Count, Look up**. Each flow is driven by scans:

- **Barcodes:** `src/lib/gs1.ts` reads GS1 (01 GTIN, 10 lot, 17 expiry, 21 serial, 00 SSCC, ...), checks the mod-10 check digit, and accepts both bracketed and raw (FNC1 / GS, `]C1`) forms. `src/lib/scan-resolve.ts` turns any scan into a product, location, LPN or order. A wrong scan beeps and says why. The handheld flows are guided: the next task is directed (receiving lines, suggested putaway locations, pick path).
- **Feedback:** distinct beep patterns (good, warn, bad, done) plus vibration where the browser supports it. A speaker toggle in the header; stored on the device.
- **Scanner settings** (Settings, Devices & printing): suffix (Enter or Tab), optional prefix, and maximum gap between keys, so the keyboard-wedge detector matches the scanner model's setup. A scanner simulator (Settings) lets you test without hardware.
- **Offline queue:** moves, counts and receipts made without a connection stay on the device (badge in the header) and are sent in order on reconnect. Only safe writes are queued (absolute-set or carrying an idempotency key). A write the server refuses (4xx) is kept and flagged for review, not dropped.
- **Devices (Admin):** Settings, Devices & printing. Create a device, show a one-time enrolment code (8 characters, valid 60 minutes), enter it on the handheld; the device holds a key and checks in every minute. On handheld screens every request carries the device key, so the **server** refuses a switched-off or re-issued device (HTTP 403 `device_locked`) and the screen locks at once. A company switch, "Only enrolled handhelds may make changes from the handheld screens", makes the server refuse handheld writes without a valid device. Honest limit: a person with a login can still use the normal app screens on any browser; this controls the handheld screens, it is not a lock on the person.
- **Kiosk:** `/handheld` installs as its own fullscreen app (its own manifest, portrait, scoped to `/handheld`), and the header button goes fullscreen and keeps the screen awake, taking the lock again whenever the page returns. A web page cannot stop someone leaving the app: for a locked-down terminal use Android screen pinning, Android Enterprise "dedicated device" (kiosk) or an MDM (Fully Kiosk, Intune, Workspace ONE) pointed at `/handheld`.
- **Company rules (Settings, Devices & printing, Handheld rules):** scan the shelf label before picking (on or off), a short pick must give a reason (stored in the audit log as `pick.short`), and **first expired, first out**: when a scanned GS1 label shows a later expiry than other usable stock of the same item, the handheld warns or refuses, naming the older stock and where it is. Stock choices on Move and Look up are listed soonest-expiry first, and stock on hold is no longer offered for moving. Rules are stored per company on the server (migration 024).
- **Device health:** each check-in reports battery, charging, connection type and online state when the browser offers them; Settings shows the battery on each handheld and flags low ones.
- **Function keys:** F1 menu, F2 Receive, F3 Putaway, F4 Pick, F5 Count, F6 Move, F7 Look up, Escape back, for rugged handhelds whose programmable keys send function keys.
- **Scanner setup:** besides setting suffix, prefix and speed by hand, "Detect my scanner" reads two scans of different barcodes and proposes the ending key, a symbol prefix and a safe gap, with warnings (no ending key, mixed keys, typing instead of scanning).
- **Label printing:** four paths. Zebra Browser Print on the same device; the server printing raw to a printer it can reach (**off by default in production**, private addresses only, restricted to a configured network and printer ports); **a print agent** (`tools/print-agent`, Node 18, no packages) running inside the warehouse network, which fetches labels from the server and prints them locally, so a cloud server works with LAN printers and no router change is needed (outgoing connections only); or a downloadable `.zpl` file, also the fallback if the others fail. Settings shows each agent label as Waiting, Printed or Failed. Migrations 022 (devices) and 023 (print agent, print jobs, device policy).

- **Offline data cache:** after each load the app keeps a copy of the company data in the browser (IndexedDB), so a handheld restarted without a connection still opens signed in, shows the saved stock and orders (banner "Showing the saved copy") and keeps queueing safe writes. Signing out deletes the copy. The copy sits on the device unencrypted, so use device lock or MDM on shared terminals.
- **Task assignment:** pick tasks can be claimed. The planner in `src/lib/domain/work-assignment.ts` proposes work by zone, skill and current workload (Settings of a person: skills; Labor screen shows the proposal). The handheld pick list shows "Yours" and "Your zone" first and claims a task when started. Honest limit: claiming and skills guide the screens and the planner; the server does not reject a pick from someone who did not claim it, and a hazmat rule is not enforced server-side.
- **Device management and updates:** an Admin can push settings to one handheld (scanner, sound, rules) and send commands (reload, sign out, print test, clear saved copy). Each is delivered once through the check-in and acknowledged. A new deployment shows an "Update available" banner and the handheld reloads when idle (`/build` reports the build id). This is web-level OTA, not a replacement for MDM.
- **Scan bridge:** `src/lib/scan-bridge.ts` accepts scans from a native scan service (Android broadcast intents such as Zebra DataWedge or Honeywell) through `window.StokkaScan` or a `stokka-scan` event. `tools/android-wrapper` is a small WebView app that forwards those broadcasts. **The wrapper has never been compiled or run on a device**; treat it as a starting point.
- **RFID:** SGTIN-96 and SSCC-96 EPCs are encoded and decoded (`src/lib/rfid.ts`), scans of an EPC resolve to the item or pallet, and an RFID item label ZPL is generated. Not tested against a real reader or tag.
- **Label designer:** Settings, Devices & printing. Design a label in dots with text, barcode and QR fields and placeholders (`{sku}`, `{location}`...), preview it, and use it for location, LPN and receiving labels. Templates are stored per company (migration 026).
- **Automation (conveyors, sorters, robots, pick-to-light):** Settings, Devices & printing, Automation. Add an endpoint (usually the controller's middleware); Stokka sends signed JSON events (`pick_task.created`, `pick_line.confirmed`, `order.shipped`) with retries and a delivery log. Verify with header `x-stokka-signature: sha256=` + hex HMAC-SHA256 of `timestamp.body` using the signing secret (`x-stokka-timestamp`). The controller can confirm a pick back with `POST /automation/inbound/pick-confirm` and the endpoint key. Addresses must be https, or http on a private network; loopback, link-local and metadata addresses are refused. Migration 027. This is the integration layer only: nothing here has been connected to a real conveyor, robot or light controller, and there is no vendor protocol (PLC, OPC UA) adapter. Voice picking exists on the desktop screens (see Modules), not as a separate handheld flow.

Tested with simulated scans, a simulated printer socket and the real print-agent program against the real API. **Not tested on physical scanners, handhelds or printers**, which this environment does not have: use "Detect my scanner" and a test label on first setup, and check the barcode symbologies your scanner has switched on.

## Accessibility and UI quality

The UI targets **WCAG 2.2 AA** and is checked by the automated axe scan (contrast, labels, names, ARIA validity, landmarks, target size), a 375px overflow check and a console-error check on every page, plus a scripted keyboard walk-through. What's in place:

- **Keyboard:** skip link, focus moves to the page heading after navigation, table rows open with Enter, and focus returns to the row when a drawer closes.
- **Tables:** caption, column scope, `aria-sort`, search with an accessible name, and live announcements of result and selection counts.
- **Forms:** the `Field` component links each label, hint and error to its control and sets `aria-invalid` automatically (`src/components/ui/field-context.ts`).
- **Color:** status text tokens (`*-text`) keep badges at or above 4.5:1. Status is never shown by color alone.
- **Targets:** at least 24×24px, including checkboxes, switches and floor-plan cells.
- **Motion and hover:** `prefers-reduced-motion` is respected globally; hover styles apply only on devices that can hover.
- **Bulk and irreversible actions:** releasing waves, closing manifests, approving adjustments, blocking locations and cancelling all go through a confirmation that previews the affected records (`src/components/shared/confirm-dialog.tsx`).
- **Dashboard:** leads with a "Needs attention" strip that links to the filtered queues.
- **Dates:** day-first and unambiguous (`06 Nov 2026`); all times are UTC.

## Not done yet

Frontend-side:

- **Screen-reader testing** on real assistive technology (VoiceOver, NVDA) and Windows forced-colors mode. Automated checks cannot replace this.
- **Hardware**: camera scanning relies on the browser's `BarcodeDetector` (Chrome and Android; not Safari or Firefox), where it falls back to a message and the keyboard-wedge path. The handheld web screen, print agent and device enrolment exist (see Handheld mode) but have not been run on physical devices; the Android wrapper is an uncompiled scaffold, there is no full MDM (use Android kiosk or an MDM, see above), and conveyors, sorters, robots and AS/RS are reached only through signed webhooks, never tested against real equipment.
- **Carriers and customs**: rates come from a built-in sample table, not live carrier quotes, and no carrier account is contacted. No customs filing or hazmat declarations beyond a surcharge.
- **Billing**: with the server, invoices also cover storage (pallet-days and unit-days from daily stock snapshots, per client rates and shelf-life rules, customer portal). The browser-only demo has no stock owners, so it bills picks, units, cartons and freight only. Storage uses each day's snapshot and the product's unit cost at that time; it is not validated against a real 3PL contract.
- **Still missing**: pallet-size data per product for unit conversion (the converter asks for cases per pallet), engineered labor standards beyond the current per-role targets, and persistent document storage. The optimiser (Planning, Optimiser tab) estimates distances from location codes, not from a surveyed floor plan.
- **i18n**: English, Italian and Albanian (see Languages). Dates can be shown in a chosen time zone (Settings, My profile); entry forms such as dock appointments still take UTC.
- **Server-side paging**: the API pages inventory, orders and the ledger (keyset cursors, searchable), but the app still loads the whole stock list at start, so screens stay comfortable only up to tens of thousands of stock rows until they page too.
- **Scale claims**: load tests ran on one machine with one Postgres, not on a cluster. Queueing, partitioning and failover are not built or tested.
- **Workflows and ownership** are enforced by the server. Task claims and skills are still enforced on the client only.

Still to build on the backend: integrations (ERP, carriers, EDI), true horizontal scaling and failover, and validation with real customers.

## Languages

Stokka is available in **English, Italian and Albanian**. Pick the language with the switcher in the top bar (or on the sign-in page); the choice is kept in the browser and English is the default.

Texts are keyed by their English wording: write `t("Some text")` (or `t("Hello {name}", { name })`) in code, then add the translation to `src/lib/i18n/it.ts` and `src/lib/i18n/sq.ts`. Missing entries fall back to English; `tests/unit/i18n.test.ts` checks that both dictionaries stay in step. A language is added by creating another dictionary and listing it in `LOCALES` in `src/lib/i18n/index.ts`.

Plurals use `{n:one|other}` inside the text (`t("{n} order{n:|s}", { n })`); each language writes its own forms. The API translates its error messages and emails by the `x-locale` header the app sends (`apps/api/src/i18n-messages.ts`); add a line there when you write a new message. Stokka AI answers in the language of the question and falls back to the screen language.

