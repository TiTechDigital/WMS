"use client";

import * as React from "react";
import { Check, Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { LOCALES, t, tx } from "@/lib/i18n";
import { useLocale } from "@/lib/i18n/provider";

/** Picks the language of the screens (English, Italian, Albanian). The choice is kept in this browser. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, setLocale } = useLocale();
  const current = LOCALES.find((l) => l.code === locale)!;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className={className} aria-label={`${current.short} – ${t("Language")}: ${current.label}`} data-testid="language-switcher">
          <Languages className="size-4" aria-hidden /> <span className="text-xs font-medium">{current.short}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-40">
        {LOCALES.map((l) => (
          <DropdownMenuItem key={l.code} onSelect={() => setLocale(l.code)} lang={l.code}>
            <span className="flex-1">{tx(l.label)}</span>
            {l.code === locale && <Check className="size-4" aria-hidden />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
