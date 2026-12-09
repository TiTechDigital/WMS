import type { AppRole } from "./permissions";

/**
 * Which screens each role sees. A screen is a "module" named after its address (/billing is "billing").
 * The Admin can then give one person more or fewer screens than their role has by default.
 * This decides what is shown; what a person may DO is decided by permissions, which the server enforces.
 */
export const MODULES = [
  "dashboard", "analytics",
  "inventory", "products", "locations", "inbound", "outbound", "picking", "shipping", "dock", "quality", "kitting", "planning",
  "transfers", "network", "lpns", "traceability", "serials", "cycle-counts", "returns", "ledger", "adjustments",
  "orders", "suppliers", "customers", "simulation", "labor", "employees",
  "insights", "billing", "documents", "designer", "import", "reports", "activity", "rules", "settings", "users",
] as const;
export type ModuleKey = (typeof MODULES)[number];
export const isModule = (s: string): s is ModuleKey => (MODULES as readonly string[]).includes(s);

/** Everything is visible to someone who only looks: nothing can be changed (permissions), and managing people stays with the Admin. */
const VIEWER: ModuleKey[] = MODULES.filter((m) => m !== "users");
/** The floor: what someone who picks, receives and moves stock needs, and nothing about money or rules. Settings is for everyone: their own profile and notifications; company settings stay read-only below Admin. */
const OPERATOR: ModuleKey[] = ["settings", "picking", "inbound", "inventory", "products", "locations", "shipping", "transfers", "network", "lpns", "returns", "quality", "kitting", "serials", "adjustments", "cycle-counts", "documents"];
const SUPERVISOR: ModuleKey[] = [...OPERATOR, "dashboard", "outbound", "orders", "dock", "planning", "traceability", "ledger", "suppliers", "customers", "labor", "employees", "insights", "reports"];
const MANAGER: ModuleKey[] = [...SUPERVISOR, "analytics", "simulation", "billing", "import", "activity", "rules", "designer"];

export const ROLE_MODULES: Record<AppRole, readonly ModuleKey[]> = {
  Viewer: VIEWER,
  Operator: OPERATOR,
  Supervisor: SUPERVISOR,
  Manager: MANAGER,
  Admin: MODULES,
};

export interface ModuleAccess { extraModules?: readonly string[]; hiddenModules?: readonly string[] }

/** The screens one person sees: their role's, plus what was added for them, minus what was taken away. An Admin always sees everything, so nobody can lock the account out. */
export function effectiveModules(role: AppRole, a: ModuleAccess = {}): Set<ModuleKey> {
  if (role === "Admin") return new Set(MODULES);
  const out = new Set<ModuleKey>(ROLE_MODULES[role]);
  for (const m of a.extraModules ?? []) if (isModule(m)) out.add(m);
  for (const m of a.hiddenModules ?? []) if (isModule(m)) out.delete(m);
  return out;
}

/** The module an address belongs to ("/billing/x" → "billing"), or null for addresses that are not screens. */
export function moduleOfPath(pathname: string): ModuleKey | null {
  const seg = pathname.split("/")[1] ?? "";
  return isModule(seg) ? seg : null;
}

/** Where a person lands: the first of their screens in the order that suits their work. */
export function homeFor(role: AppRole, mods: ReadonlySet<string>): string {
  const order = role === "Operator" ? ["picking", "inbound", "inventory"] : ["dashboard", "picking", "inventory", "orders"];
  const first = order.find((m) => mods.has(m)) ?? MODULES.find((m) => mods.has(m));
  return first ? `/${first}` : "/login";
}

/** What a role has by default, split into the pieces to store for one person: what to add and what to hide. */
export function accessDiff(role: AppRole, wanted: ReadonlySet<string>): { extraModules: ModuleKey[]; hiddenModules: ModuleKey[] } {
  const base = new Set<string>(ROLE_MODULES[role]);
  return {
    extraModules: MODULES.filter((m) => wanted.has(m) && !base.has(m)),
    hiddenModules: MODULES.filter((m) => !wanted.has(m) && base.has(m)),
  };
}
