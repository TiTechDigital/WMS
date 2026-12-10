"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { AuthCta } from "./auth-cta";

/** Hamburger menu for small screens: the old scrolling strip cut "Accedi" off and hid the sections. */
export function MobileNav({ items }: { items: { href: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="menu-mobile"
        aria-label={open ? "Chiudi il menu" : "Apri il menu"}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex size-10 items-center justify-center rounded-md border border-border bg-surface text-foreground"
      >
        {open ? <X className="size-5" /> : <Menu className="size-5" />}
      </button>
      {open ? (
        <nav id="menu-mobile" aria-label="Principale (mobile)" className="absolute inset-x-0 top-full border-b border-border bg-surface shadow-pop">
          <div className="mx-auto flex max-w-6xl flex-col px-4 py-2">
            {items.map((n) => (
              <Link key={n.href} href={n.href} className="border-b border-border/60 py-3.5 text-base font-medium last:border-0">{n.label}</Link>
            ))}
            <AuthCta className="my-3 h-11 w-full justify-center text-base" />
          </div>
        </nav>
      ) : null}
    </div>
  );
}
