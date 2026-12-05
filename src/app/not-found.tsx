import Link from "next/link";
import { t } from "@/lib/i18n";

export default function NotFound() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="text-center">
        <div className="font-mono text-xs text-muted-foreground">{t("404 · LOCATION NOT FOUND")}</div>
        <h1 className="mt-2 text-lg font-semibold">{t("This bin doesn’t exist")}</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">{t("The page you scanned could not be located in the system.")}</p>
        <Link href="/dashboard" className="mt-4 inline-flex h-8 items-center rounded-md bg-primary px-3 text-[13px] font-medium text-white">
          {t("Back to dashboard")}
        </Link>
      </div>
    </div>
  );
}
