"use client";

import * as React from "react";
import { applySession, CURRENT_USER, type SessionUser } from "@/lib/session";
import { can as canRole, ROLES, type AppRole, type Permission } from "@/lib/domain/permissions";

const KEY = "wms.session";
type Status = "loading" | "authed" | "anon";

interface AuthCtx {
  status: Status;
  user: SessionUser | null;
  can: (p: Permission) => boolean;
  signIn: (u: SessionUser) => void;
  signOut: () => void;
}
const Ctx = React.createContext<AuthCtx | null>(null);

const isUser = (v: unknown): v is SessionUser => {
  const u = v as SessionUser;
  return !!u && typeof u.name === "string" && typeof u.email === "string" && ROLES.includes(u.role as AppRole);
};

/**
 * Demo session kept in localStorage. It gates the UI and the store's actions, but a browser
 * can never be trusted to enforce access: the backend must repeat every check.
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<SessionUser | null>(null);
  const [status, setStatus] = React.useState<Status>("loading");

  React.useEffect(() => {
    try {
      const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "null");
      if (isUser(raw)) {
        applySession(raw);
        setUser(raw);
        setStatus("authed");
        return;
      }
    } catch {
      /* corrupt session: treat as signed out */
    }
    setStatus("anon");
  }, []);

  const signIn = React.useCallback((u: SessionUser) => {
    applySession(u);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(u));
    } catch {
      /* storage unavailable: session lasts until reload */
    }
    setUser(u);
    setStatus("authed");
  }, []);

  const signOut = React.useCallback(() => {
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    setUser(null);
    setStatus("anon");
  }, []);

  const value = React.useMemo<AuthCtx>(
    () => ({ status, user, signIn, signOut, can: (p) => canRole(user?.role ?? CURRENT_USER.role, p) }),
    [status, user, signIn, signOut]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
