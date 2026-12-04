import type { Metadata } from "next";
import { ForgotPasswordView } from "@/components/modules/auth/password-reset-views";

export const metadata: Metadata = { title: "Forgot password" };

export default function Page() {
  return <ForgotPasswordView />;
}
