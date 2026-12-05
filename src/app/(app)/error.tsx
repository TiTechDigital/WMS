"use client";

import * as React from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";

/** Route-level error boundary: a failed screen never takes down the shell, and the user can retry. */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  React.useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className="mx-auto mt-16 max-w-md rounded-lg border bg-surface p-6 text-center shadow-card">
      <span className="mx-auto mb-3 flex size-9 items-center justify-center rounded-full bg-danger-soft text-danger-text" aria-hidden>
        <AlertTriangle className="size-4" />
      </span>
      <h1 className="text-sm font-semibold">{t("This page failed to load")}</h1>
      <p className="mt-1 text-[13px] text-muted-foreground">{t("Nothing you entered elsewhere was lost. Try again, or go back to the dashboard.")}</p>
      {error.digest && <p className="mt-2 font-mono text-2xs text-muted-foreground">{t("Reference")} {error.digest}</p>}
      <div className="mt-4 flex justify-center gap-2">
        <Button onClick={reset}>{t("Try again")}</Button>
        <Button variant="secondary" onClick={() => (window.location.href = "/dashboard")}>
          {t("Dashboard")}
        </Button>
      </div>
    </div>
  );
}
