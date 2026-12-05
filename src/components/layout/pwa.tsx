"use client";

import * as React from "react";
import { WifiOff } from "lucide-react";
import { t } from "@/lib/i18n";

/** Registers the service worker in production builds only, so dev hot-reload is never cached. */
export function PwaRegister() {
  React.useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {
      /* offline support is an enhancement: ignore registration failures */
    });
  }, []);
  return null;
}

export function useOnline() {
  const [online, setOnline] = React.useState(true);
  React.useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 bg-warning-soft px-4 py-1.5 text-xs font-medium text-warning-text">
      <WifiOff className="size-3.5" aria-hidden />
      {t("You are offline. Changes stay on this device and the data on screen may be out of date.")}
    </div>
  );
}
