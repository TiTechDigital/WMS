import { describe, expect, it } from "vitest";
import { accessDiff, effectiveModules, homeFor, moduleOfPath, MODULES, ROLE_MODULES } from "@/lib/domain/modules";
import { visibleNavigation, ALL_NAV_ITEMS } from "@/lib/navigation";

describe("screens per role", () => {
  it("every screen in the menu is a known module, and every module has a screen", () => {
    const fromMenu = ALL_NAV_ITEMS.map((i) => moduleOfPath(i.href));
    expect(fromMenu.every(Boolean)).toBe(true);
    expect(new Set(fromMenu)).toEqual(new Set(MODULES));
  });

  it("a worker sees the floor and nothing about money, rules, settings or people", () => {
    const op = effectiveModules("Operator");
    for (const m of ["picking", "inbound", "inventory", "transfers", "shipping"] as const) expect(op.has(m)).toBe(true);
    for (const m of ["billing", "rules", "users", "analytics", "activity", "import"] as const) expect(op.has(m)).toBe(false);
    expect(op.has("settings")).toBe(true); // their own profile and notifications
  });

  it("someone who only looks sees every screen except people management", () => {
    const v = effectiveModules("Viewer");
    expect(v.has("billing") && v.has("picking") && v.has("rules")).toBe(true);
    expect(v.has("users")).toBe(false);
  });

  it("each step up adds screens, and only an Admin manages people and settings", () => {
    for (const [lo, hi] of [["Operator", "Supervisor"], ["Supervisor", "Manager"], ["Manager", "Admin"]] as const) {
      expect([...ROLE_MODULES[lo]].every((m) => ROLE_MODULES[hi].includes(m))).toBe(true);
      expect(ROLE_MODULES[hi].length).toBeGreaterThan(ROLE_MODULES[lo].length);
    }
    expect(effectiveModules("Manager").has("billing")).toBe(true);
    expect(effectiveModules("Manager").has("users")).toBe(false);
    expect(effectiveModules("Admin").size).toBe(MODULES.length);
  });

  it("one person can get more or fewer screens than the role, but an Admin cannot be locked out", () => {
    const m = effectiveModules("Operator", { extraModules: ["dock", "nonsense"], hiddenModules: ["returns"] });
    expect(m.has("dock")).toBe(true);
    expect(m.has("returns")).toBe(false);
    expect(effectiveModules("Admin", { hiddenModules: ["users", "settings"] }).has("users")).toBe(true);
  });

  it("stores only what differs from the role", () => {
    const wanted = new Set<string>([...ROLE_MODULES.Operator, "dock"]);
    wanted.delete("returns");
    expect(accessDiff("Operator", wanted)).toEqual({ extraModules: ["dock"], hiddenModules: ["returns"] });
    expect(accessDiff("Operator", new Set(ROLE_MODULES.Operator))).toEqual({ extraModules: [], hiddenModules: [] });
  });

  it("finds the screen of an address and a home for each role", () => {
    expect(moduleOfPath("/billing/x")).toBe("billing");
    expect(moduleOfPath("/login")).toBeNull();
    expect(homeFor("Operator", effectiveModules("Operator"))).toBe("/picking");
    expect(homeFor("Manager", effectiveModules("Manager"))).toBe("/dashboard");
    expect(homeFor("Viewer", effectiveModules("Viewer"))).toBe("/dashboard");
  });

  it("the menu drops screens the person does not have, and hides user management without a server", () => {
    const op = effectiveModules("Operator");
    const titles = (api: boolean, m = op) => visibleNavigation((x) => m.has(x), api).flatMap((s) => s.items.map((i) => i.title));
    expect(titles(true)).toContain("Picking & Packing");
    expect(titles(true)).not.toContain("Billing");
    expect(visibleNavigation((x) => op.has(x), true).every((s) => s.items.length > 0)).toBe(true);
    const admin = effectiveModules("Admin");
    expect(titles(true, admin)).toContain("Users & Access");
    expect(titles(false, admin)).not.toContain("Users & Access");
  });
});

import { matchesNav } from "@/lib/navigation";
describe("search for a screen", () => {
  const find = (q: string) => ALL_NAV_ITEMS.filter((i) => matchesNav(i, q)).map((i) => i.title);
  it("finds lots, users and people by the words people use", () => {
    expect(find("lots")).toContain("Lot Traceability");
    expect(find("lot")).toContain("Lot Traceability");
    expect(find("users")).toContain("Users & Access");
    expect(find("people")).toContain("Users & Access");
    expect(find("batch recall")).toContain("Lot Traceability");
    expect(find("zzzz")).toEqual([]);
    expect(find("").length).toBe(ALL_NAV_ITEMS.length);
  });
});
