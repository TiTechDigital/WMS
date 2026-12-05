"use client";

import * as React from "react";
import { toast } from "sonner";
import { api, apiSession, API_MODE } from "@/lib/api-session";
import { flushQueue, readQueue } from "@/lib/offline-queue";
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
    };
    void run();
    window.addEventListener("online", run);
    const timer = setInterval(run, 20_000);
    return () => { window.removeEventListener("online", run); clearInterval(timer); };
  }, [status]);
  return null;
}
