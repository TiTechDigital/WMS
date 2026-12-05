import { t } from "@/lib/i18n";
export default function Loading() {
  return (
    <div role="status" aria-live="polite" aria-label={t("Loading page")} className="space-y-4">
      <div className="h-7 w-48 animate-pulse rounded bg-accent/70" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-16 animate-pulse rounded-lg bg-accent/60" />
        ))}
      </div>
      <div className="h-80 animate-pulse rounded-lg bg-accent/50" />
      <span className="sr-only">{t("Loading…")}</span>
    </div>
  );
}
