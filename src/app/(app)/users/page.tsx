import type { Metadata } from "next";
import { UsersView } from "@/components/modules/users/users-view";

export const metadata: Metadata = { title: "Users & Access" };

export default function Page() {
  return <UsersView />;
}
