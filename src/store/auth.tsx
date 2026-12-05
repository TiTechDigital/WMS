"use client";

import * as React from "react";
import { applySession, CURRENT_USER, type SessionUser } from "@/lib/session";
import { API_MODE, api, apiSession } from "@/lib/api-session";
import { clearSnapshot, readSnapshot } from "@/lib/offline-cache";
import { cleanQueue, setQueueOwner } from "@/lib/offline-queue";
import { looksOffline } from "@/lib/offline-queue";
import { can as canRole, ROLES, type AppRole, type Permission } from "@/lib/domain/permissions";
import { effectiveModules, type ModuleKey } from "@/lib/domain/modules";

const KEY = "wms.session";
type Status = "loading" | "authed" | "anon";

interface AuthCtx {
  status: Status;
  user: SessionUser | null;
  can: (p: Permission) => boolean;
  /** Whether this person's menu includes a screen. */
  canSee: (m: ModuleKey) => boolean;
  modules: ReadonlySet<ModuleKey>;
  signIn: (u: SessionUser) => void;
  signOut: () => void;
  /** API mode: real sign-in against the server. Rejects with the server's message. */
  signInWithPassword: (tenant: string, email: string, password: string, code?: string) => Promise<SessionUser>;
}
const Ctx = React.createContext<AuthCtx | null>(null);

const fromApi = (u: { name: string; email: string; role: string; extraModules?: string[]; hiddenModules?: string[]; portalCustomer?: string | null }): SessionUser => ({ name: u.name, email: u.email, role: u.role as AppRole, extraModules: u.extraModules, hiddenModules: u.hiddenModules, portalCustomer: u.portalCustomer ?? null });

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
    if (API_MODE) {
      // The session is a server cookie we cannot read: ask the server who we are.
      api.me().then((u) => { const s = fromApi(u); applySession(s); setQueueOwner(s.email); cleanQueue(); setUser(s); setStatus("authed"); }).catch(async (e) => {
        // No connection is not the same as signed out: a device that was signed in keeps working from its saved copy.
        const snap = looksOffline(e) ? await readSnapshot() : null;
        if (snap) { applySession(snap.user); setQueueOwner(snap.user.email); cleanQueue(); setUser(snap.user); setStatus("authed"); } else setStatus("anon");
      });
      return;
    }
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
    setQueueOwner(u.email);
    try {
      window.localStorage.setItem(KEY, JSON.stringify(u));
    } catch {
      /* storage unavailable: session lasts until reload */
    }
    setUser(u);
    setStatus("authed");
  }, []);

  const signInWithPassword = React.useCallback(async (tenant: string, email: string, password: string, code?: string) => {
    const u = await api.login(tenant, email, password, code);
    const s = fromApi(u);
    applySession(s);
    setQueueOwner(s.email);
    cleanQueue();
    setUser(s);
    setStatus("authed");
    return s;
  }, []);

  const signOut = React.useCallback(() => {
    cleanQueue(); setQueueOwner(null); // drop refused changes; unsent ones stay for their author only
    if (API_MODE) { void api.logout().catch(() => undefined); void clearSnapshot(); apiSession.hydrated = false; apiSession.snapshotAt = null; }
    try {
      window.localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    setUser(null);
    setStatus("anon");
  }, []);

  const modules = React.useMemo(() => effectiveModules(user?.role ?? CURRENT_USER.role, user ?? {}), [user]);
  const value = React.useMemo<AuthCtx>(
    () => ({ status, user, signIn, signOut, signInWithPassword, can: (p) => canRole(user?.role ?? CURRENT_USER.role, p), modules, canSee: (m) => modules.has(m) }),
    [status, user, signIn, signOut, signInWithPassword, modules]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
