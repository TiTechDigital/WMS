"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { homeFor, moduleOfPath } from "@/lib/domain/modules";
import { useAuth } from "@/store/auth";
import { CURRENT_USER } from "@/lib/session";
import { t } from "@/lib/i18n";

/**
 * Shows a screen only to people whose menu includes it. Someone who types the address of a screen they do not have
 * (or follows an old link) sees a short explanation. The default landing page sends each person to their own home instead.
 * The server separately refuses anything their role may not do.
 */
export function ModuleGuard({ children }: { children: React.ReactNode }) {
  const { canSee, modules, user } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const mod = moduleOfPath(pathname);
  const allowed = !mod || canSee(mod);
  const home = homeFor(user?.role ?? CURRENT_USER.role, modules);
  const isLanding = pathname === "/dashboard" || pathname === "/";

  React.useEffect(() => {
    if (!allowed && isLanding && home !== pathname) router.replace(home);
  }, [allowed, isLanding, home, pathname, router]);

  if (allowed) return <>{children}</>;
  if (isLanding) return <div className="h-40 animate-pulse rounded-lg bg-accent/60" />;
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-20 text-center" role="alert" data-testid="no-access">
      <div className="flex size-11 items-center justify-center rounded-full bg-accent"><Lock className="size-5 text-muted-foreground" /></div>
      <h1 className="text-lg font-semibold tracking-tight">{t("This screen is not part of your access")}</h1>
      <p className="text-sm text-muted-foreground">{t("Your account (")}{user?.role ?? CURRENT_USER.role}{t(") does not include this page. If you need it, ask your administrator to add it to your account.")}</p>
      <Button asChild><Link href={home}>{t("Go to my home")}</Link></Button>
    </div>
  );
}
