"use client";

import * as React from "react";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WmsStoreProvider } from "@/store/wms-store";
import { AuthProvider } from "@/store/auth";
import { ApiSync } from "@/store/api-sync";
import { OfflineSync } from "@/store/offline-sync";
import { TZ_STORAGE_KEY, setDisplayTimeZone } from "@/lib/format";
import { I18nProvider } from "@/lib/i18n/provider";
import { installScanBridge } from "@/lib/scan-bridge";

function ScanBridge() {
  React.useEffect(() => installScanBridge(), []);
  return null;
}

// Applied before any page renders: pages only mount after sign-in, so this cannot cause a hydration mismatch.
if (typeof window !== "undefined") {
  try { setDisplayTimeZone(window.localStorage.getItem(TZ_STORAGE_KEY) ?? "UTC"); } catch { /* storage blocked: keep UTC */ }
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <I18nProvider>
    <AuthProvider>
    <WmsStoreProvider>
      <TooltipProvider delayDuration={250}>
        <ApiSync />
        <OfflineSync />
        <ScanBridge />
        {children}
        <Toaster
          position="bottom-right"
          toastOptions={{
            classNames: {
              toast: "!rounded-md !border !border-border !shadow-pop !text-[13px] !font-sans",
              description: "!text-xs !text-muted-foreground",
            },
          }}
        />
      </TooltipProvider>
    </WmsStoreProvider>
    </AuthProvider>
    </I18nProvider>
  );
}
