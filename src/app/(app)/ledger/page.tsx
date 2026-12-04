import type { Metadata } from "next";
import { LedgerView } from "@/components/modules/ledger/ledger-view";

export const metadata: Metadata = { title: "Stock Ledger" };

export default function Page() {
  return <LedgerView />;
}
