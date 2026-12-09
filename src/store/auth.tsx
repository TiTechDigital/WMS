"use client";

import * as React from "react";
import { applySession, CURRENT_USER, type SessionUser } from "@/lib/session";
import { API_MODE, api, apiSession } from "@/lib/api-session";
import { clearSnapshot, readAnySnapshot } from "@/lib/offline-cache";
import { offlineSessionAllowed } from "@/lib/offline-session";
import { hasPin } from "@/lib/device-lock";
import { cleanQueue, setQueueOwner } from "@/lib/offline-queue";
import { ApiError } from "@/lib/api-client";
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
  /** True while the handheld was reopened without a connection and the sign-in has not been checked with the server yet. */
  offlineSession: boolean;
  signInWithPassword: (tenant: string, email: string, password: string, code?: string) => Promise<SessionUser>;
}
const Ctx = React.createContext<AuthCtx | null>(null);

const fromApi = (u: { id: string; tenantId: string; name: string; email: string; role: string; extraModules?: string[]; hiddenModules?: string[]; portalCustomer?: string | null }): SessionUser => ({ accountKey: `${u.tenantId}:${u.id}`, name: u.name, email: u.email, role: u.role as AppRole, extraModules: u.extraModules, hiddenModules: u.hiddenModules, portalCustomer: u.portalCustomer ?? null });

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
  const [offlineSession, setOfflineSession] = React.useState(false);

  React.useEffect(() => {
    if (API_MODE) {
      // The session is a server cookie we cannot read: ask the server who we are.
      const verify = () => api.me().then((u) => {
        const s = fromApi(u);
        applySession(s);
        setQueueOwner(s.accountKey ?? null);
        cleanQueue();
        setUser(s);
        setStatus("authed");
        setOfflineSession(false);
      });
      verify().catch(async (e: unknown) => {
        if (e instanceof ApiError && e.status === 401) { void clearSnapshot(); setQueueOwner(null); setStatus("anon"); return; }
        // No answer at all (no connection): on a handheld that was signed in before, carry on from this device's copy, for a limited time.
        const snap = e instanceof ApiError && e.status < 500 ? null : await readAnySnapshot();
        if (snap && hasPin(snap.user.accountKey) && offlineSessionAllowed(snap.savedAt, location.pathname)) {
          const s = snap.user;
          applySession(s);
          setQueueOwner(s.accountKey ?? null);
          setUser(s);
          setOfflineSession(true);
          setStatus("authed");
          // As soon as the server can be reached, check the sign-in for real. Refused: back to the sign-in page.
          const check = () => verify().then(() => window.removeEventListener("online", check)).catch((err: unknown) => {
            if (err instanceof ApiError && err.status === 401) window.dispatchEvent(new Event("wms:session-expired"));
          });
          window.addEventListener("online", check);
          return;
        }
        setQueueOwner(null);
        setStatus("anon");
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

  React.useEffect(() => {
    if (!API_MODE) return;
    const expire = () => {
      setQueueOwner(null);
      void clearSnapshot();
      apiSession.hydrated = false;
      apiSession.snapshotAt = null;
      setUser(null);
      setStatus("anon");
    };
    window.addEventListener("wms:session-expired", expire);
    return () => window.removeEventListener("wms:session-expired", expire);
  }, []);

  const signIn = React.useCallback((u: SessionUser) => {
    applySession(u);
    setQueueOwner(null);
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
    setQueueOwner(s.accountKey ?? null);
    cleanQueue();
    setUser(s);
    setStatus("authed");
    return s;
  }, []);

  const signOut = React.useCallback(() => {
    cleanQueue(); setQueueOwner(null);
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
    () => ({ status, user, offlineSession, signIn, signOut, signInWithPassword, can: (p) => canRole(user?.role ?? CURRENT_USER.role, p), modules, canSee: (m) => modules.has(m) }),
    [status, user, offlineSession, signIn, signOut, signInWithPassword, modules]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const ctx = React.useContext(Ctx);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
