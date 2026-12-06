import type { AppRole } from "@/lib/domain/permissions";

/**
 * The signed-in user as the rest of the app sees it. Mutated by `AuthProvider` on sign-in so
 * that actor names on audit events and permission checks follow the session. With a backend,
 * this comes from the authenticated session and permissions are enforced on the server too.
 */
export const CURRENT_USER = {
  name: "Alex Morgan",
  email: "alex.morgan@northstar-logistics.com",
  role: "Manager" as AppRole,
  company: "Northstar Logistics",
};

export type SessionUser = Pick<typeof CURRENT_USER, "name" | "email" | "role"> & { accountKey?: string; extraModules?: string[]; hiddenModules?: string[]; /** Set for a customer-portal login (the client it belongs to). */ portalCustomer?: string | null };
export const applySession = (u: SessionUser) => Object.assign(CURRENT_USER, u);
