import { catalogById, logoPath } from "@/lib/domain/carrier-catalog";
import { cn } from "@/lib/utils";

/** A carrier's logo tile. `id` is a catalog id (or a built-in kind such as "ups"); anything else shows the generic parcel tile. */
export function CarrierLogo({ id, name, size = 32, className }: { id?: string | null; name?: string; size?: number; className?: string }) {
  const known = id ? catalogById(id) : undefined;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={known ? logoPath(known.id) : "/carriers/other.svg"} alt="" aria-hidden width={size} height={size} className={cn("shrink-0 rounded-md", className)} title={name ?? known?.name} />;
}
