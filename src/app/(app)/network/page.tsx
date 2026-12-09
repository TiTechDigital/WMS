import type { Metadata } from "next";
import { NetworkView } from "@/components/modules/network/network-view";

export const metadata: Metadata = { title: "Network" };

export default function Page() {
  return <NetworkView />;
}
