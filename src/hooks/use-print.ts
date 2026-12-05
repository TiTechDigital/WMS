"use client";

import * as React from "react";
import { toast } from "sonner";
import { api, API_MODE } from "@/lib/api-session";
import { printZpl } from "@/lib/print";
import { t } from "@/lib/i18n";

/** Prints ZPL on the printer this browser is set up for, telling the person where it went (or that a file was saved instead). */
export function usePrint() {
  return React.useCallback(async (zpl: string, filename: string) => {
    const r = await printZpl(zpl, filename, API_MODE ? (id, z) => api.printOnDevice(id, z) : undefined);
    if (r.via === "browser-print" && r.ok) toast.success(t("Sent to the printer"));
    else if (r.via === "server" && r.ok) toast.success(r.queued ? t("Queued for the print agent") : t("Sent to the network printer"), r.queued ? { description: t("It prints when the agent on the warehouse network collects it.") } : undefined);
    else if (r.ok) toast.message(t("Label file saved"), { description: t("Choose a printer in Settings → Devices & printing to print directly.") });
    else toast.warning(t("Could not print, so a file was saved instead"), { description: r.error });
    return r;
  }, []);
}
