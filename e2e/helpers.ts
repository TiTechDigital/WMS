import { expect, type Page } from "@playwright/test";

export type Role = "Viewer" | "Operator" | "Supervisor" | "Manager" | "Admin";

/** Seed a signed-in session before any page script runs. */
export async function signInAs(page: Page, role: Role = "Manager") {
  await page.addInitScript(
    ([r]) => {
      // Seed once per tab so that signing out inside a test sticks across later navigations.
      if (window.sessionStorage.getItem("e2e.seeded")) return;
      window.sessionStorage.setItem("e2e.seeded", "1");
      window.localStorage.setItem("wms.session", JSON.stringify({ name: `Test ${r}`, email: `${String(r).toLowerCase()}@example.com`, role: r }));
    },
    [role]
  );
}

/** Collect console errors and uncaught exceptions; call `expectClean()` at the end of a test. */
export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // The service worker is production-only and may be absent when a test blocks the network on purpose.
    if (/Failed to load resource|net::ERR_/.test(text)) return;
    errors.push(`console: ${text}`);
  });
  return { expectClean: () => expect(errors, errors.join("\n")).toEqual([]) };
}

export const ROUTES = [
  "/dashboard", "/analytics", "/inventory", "/products", "/locations", "/inbound", "/outbound", "/picking",
  "/transfers", "/planning", "/shipping", "/dock", "/quality", "/kitting", "/billing", "/import", "/insights", "/ledger", "/documents", "/traceability", "/serials", "/simulation", "/labor", "/rules", "/lpns", "/cycle-counts", "/returns", "/adjustments", "/orders", "/suppliers", "/customers", "/employees",
  "/reports", "/activity", "/settings", "/designer",
];
