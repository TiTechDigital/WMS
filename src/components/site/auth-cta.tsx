"use client";

import { useAuth } from "@/store/auth";
import { buttonVariants } from "@/components/ui/button";
import { APP_URL } from "@/lib/site-content";

/** "Accedi" for visitors, "Apri Stokka" for someone who already has a session. The page itself never forces a login. */
export function AuthCta({ className }: { className?: string }) {
  const { status } = useAuth();
  const authed = status === "authed";
  return (
    // A plain link to the app's own domain: on stokkawms.com there is no app and no session.
    <a href={`${APP_URL}${authed ? "/dashboard" : "/login"}`} className={buttonVariants({ variant: "secondary", size: "default", className })}>
      {authed ? "Apri Stokka" : "Accedi"}
    </a>
  );
}
