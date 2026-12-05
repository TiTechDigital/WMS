import type { Metadata } from "next";
import { PortalView } from "@/components/modules/portal/portal-view";

export const metadata: Metadata = { title: "Customer portal" };

export default function Page() {
  return <PortalView />;
}
