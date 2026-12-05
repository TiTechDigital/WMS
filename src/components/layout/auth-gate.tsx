"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/store/auth";
import { t } from "@/lib/i18n";

/** Sends signed-out visitors to /login and remembers where they were going. */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { status, user } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  React.useEffect(() => {
    if (status === "anon") router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    // A customer-portal login has one page; the server refuses it everywhere else.
    if (status === "authed" && user?.portalCustomer) router.replace("/portal");
  }, [status, user, router, pathname]);

  if (status !== "authed" || user?.portalCustomer) {
    return (
      <div className="flex min-h-screen items-center justify-center" role="status" aria-live="polite">
        <span className="text-sm text-muted-foreground">{status === "loading" ? t("Loading your workspace…") : t("Redirecting to sign in…")}</span>
      </div>
    );
  }
  return <>{children}</>;
}
