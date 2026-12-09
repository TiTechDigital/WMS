"use client";

import * as React from "react";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import { flushQueue, keepStorage, mine, readQueue } from "@/lib/offline-queue";
import * as q from "@/lib/offline-queue";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";

/** Sends queued writes when the connection is back, then reloads server state. */
export function OfflineSync() {
  const { status } = useAuth();
  React.useEffect(() => {
    if (!API_MODE || status !== "authed") return;
    const run = async () => {
      if (!readQueue().length || !navigator.onLine) return;
      const n = await flushQueue(api.replay);
      if (n) { toast.success(t("{n} saved changes sent", { n })); await apiSession.refresh(); }
      // The sign-in ran out while the device was away: the changes stay saved, and go out after signing in again as the same person.
      if (q.lastFlushStopped === 401 && mine().length) toast.warning(t("Sign in again to send {n} saved changes", { n: mine().length }), { id: "queue-401" });
    };
    void run();
    void keepStorage();
    const visible = () => { if (document.visibilityState === "visible") void run(); };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", run);
    const timer = setInterval(run, 20_000);
    return () => { window.removeEventListener("online", run); document.removeEventListener("visibilitychange", visible); clearInterval(timer); };
  }, [status]);
  return null;
}
