"use client";

import Link from "next/link";
import { useAuth } from "@/store/auth";
import { buttonVariants } from "@/components/ui/button";

/** "Accedi" for visitors, "Apri Stokka" for someone who already has a session. The page itself never forces a login. */
export function AuthCta({ className }: { className?: string }) {
  const { status } = useAuth();
  const authed = status === "authed";
  return (
    <Link href={authed ? "/dashboard" : "/login"} className={buttonVariants({ variant: "secondary", size: "default", className })}>
      {authed ? "Apri Stokka" : "Accedi"}
    </Link>
  );
}
