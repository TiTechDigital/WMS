export const ROLES = ["Viewer", "Operator", "Supervisor", "Manager", "Admin"] as const;
export type AppRole = (typeof ROLES)[number];

export type Permission =
  | "inventory.adjust"
  | "stock.post"
  | "adjustment.approve"
  | "count.manage"
  | "count.approve"
  | "order.release"
  | "returns.process"
  | "settings.edit"
  | "catalog.edit"
  | "location.block"
  | "transfer.create"
  | "inbound.receive"
  | "pick.execute"
  | "stock.hold"
  | "lpn.manage"
  | "rules.edit"
  | "plan.release"
  | "ship.label"
  | "dock.manage"
  | "qc.inspect"
  | "kit.build"
  | "billing.manage"
  | "doc.upload"
  | "doc.delete"
  | "layout.edit"
  | "users.manage"
  | "money.view";

/** Minimum role required for each permission. Ranks follow the order of `ROLES`. */
const MIN_ROLE: Record<Permission, AppRole> = {
  "pick.execute": "Operator",
  "inbound.receive": "Operator",
  "transfer.create": "Operator",
  "inventory.adjust": "Operator",
  "stock.post": "Manager",
  "returns.process": "Operator",
  "count.manage": "Supervisor",
  "order.release": "Supervisor",
  "catalog.edit": "Supervisor",
  "location.block": "Supervisor",
  "adjustment.approve": "Manager",
  "count.approve": "Manager",
  "settings.edit": "Admin",
  "layout.edit": "Manager",
  "users.manage": "Admin",
  "stock.hold": "Supervisor",
  "lpn.manage": "Operator",
  "rules.edit": "Manager",
  "plan.release": "Supervisor",
  "ship.label": "Operator",
  "dock.manage": "Supervisor",
  "qc.inspect": "Operator",
  "kit.build": "Operator",
  "billing.manage": "Manager",
  "doc.upload": "Operator",
  "doc.delete": "Supervisor",
  /** Costs, prices and stock value. The floor (Operator) and Viewer-below-Supervisor do not see them. */
  "money.view": "Supervisor",
};

export const roleRank = (r: AppRole) => ROLES.indexOf(r);
export const can = (role: AppRole, permission: Permission) => roleRank(role) >= roleRank(MIN_ROLE[permission]);
export const requiredRole = (permission: Permission) => MIN_ROLE[permission];
