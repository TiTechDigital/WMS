import type { Metadata } from "next";
import { DockView } from "@/components/modules/dock/dock-view";

export const metadata: Metadata = { title: "Dock & Cross-dock" };

export default function Page() {
  return <DockView />;
}
