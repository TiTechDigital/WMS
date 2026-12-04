import type { Metadata } from "next";
import { ShippingView } from "@/components/modules/shipping/shipping-view";

export const metadata: Metadata = { title: "Shipping" };

export default function Page() {
  return <ShippingView />;
}
