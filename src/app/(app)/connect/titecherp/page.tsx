import type { Metadata } from "next";
import { Suspense } from "react";
import { TitechErpConnectView } from "@/components/modules/settings/titecherp-connect-view";

export const metadata: Metadata = { title: "Connect TiTechERP" };

export default function Page() {
  return (
    <Suspense>
      <TitechErpConnectView />
    </Suspense>
  );
}
