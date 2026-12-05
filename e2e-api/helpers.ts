import { expect, request as pwRequest, type Page } from "@playwright/test";

export const API = "http://localhost:4100";
/** Where a print agent connects in production: the web app's /api, so the edge secret is added. Direct calls to the API host are refused (EDGE_ENFORCE). */
export const AGENT_API = "http://localhost:3200/api";
/** Setup calls from the test itself play the part of the web app's edge. */
export const EDGE_HEADERS = { "x-stokka-edge": "e2e-edge-secret-0123456789abcdef-aaaa" };
export const PASSWORD = "demo-password-123";
export type Role = "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin";
export const email = (r: Role) => `${r.toLowerCase()}@demo.test`;
let counter = Date.now() % 1_000_000;
/** A number nobody has used in this run. */
export const uniq = (prefix: string) => `${prefix}-${++counter}`;

/** Browser sign-in through the real login form. */
export async function signIn(page: Page, role: Role) {
  await page.goto("/login");
  await page.getByLabel("Company").fill("demo");
  await page.getByLabel("Work email").fill(email(role));
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !/\/login/.test(u.pathname)); // each role lands on its own home
}

export const go = async (page: Page, link: RegExp) => { await page.getByRole("link", { name: link }).first().click(); await page.waitForLoadState("networkidle"); };

/** Direct API access as a role, for setting up and checking data without going through the screens. */
export async function api(role: Role) {
  const ctx = await pwRequest.newContext({ baseURL: API, extraHTTPHeaders: EDGE_HEADERS });
  const r = await ctx.post("/auth/login", { data: { tenant: "demo", email: email(role), password: PASSWORD } });
  expect(r.ok()).toBeTruthy();
  const get = async <T = Record<string, never>>(path: string) => { const x = await ctx.get(path); expect(x.ok(), path).toBeTruthy(); return (await x.json()) as T; };
  const post = async (path: string, data?: object) => { const x = await ctx.post(path, { data }); return { status: x.status(), body: await x.json().catch(() => ({})) as Record<string, unknown> }; };
  const sites = (await get<{ sites: { id: string; code: string }[] }>("/sites")).sites;
  const siteId = sites.find((s) => s.code === "WH-ATL")!.id;
  return { ctx, get, post, siteId, dispose: () => ctx.dispose() };
}
export type Api = Awaited<ReturnType<typeof api>>;

type Row = { id: string; productId: string; locationId: string; locationCode: string; sku: string; available: number; total: number; reserved: number; hold: string | null };
/** A stock record with plenty of free units that is not on hold. `taken` lets one test avoid another's rows. */
export async function freeStock(a: Api, min = 40, skip = 0): Promise<Row> {
  const rows = (await a.get<{ inventory: Row[] }>(`/sites/${a.siteId}/inventory`)).inventory.filter((r) => r.available >= min && !r.hold);
  expect(rows.length).toBeGreaterThan(skip);
  return rows[skip];
}
export const toastText = async (page: Page) => (await page.locator("[data-sonner-toast]").allInnerTexts()).join(" // ").replace(/\n/g, " ");
export const expectToast = (page: Page, text: string | RegExp) => expect(page.locator("[data-sonner-toast]").filter({ hasText: text }).first()).toBeVisible();
