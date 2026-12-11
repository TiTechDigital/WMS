import type { Metadata } from "next";
import { Suspense } from "react";
import { ConnectView } from "@/components/modules/auth/connect-view";

export const metadata: Metadata = { title: "Connect to Stokka", robots: { index: false, follow: false } };

export default function Page() {
  return (
    <Suspense>
      <ConnectView />
    </Suspense>
  );
}
