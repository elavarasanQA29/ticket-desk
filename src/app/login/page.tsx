"use client";

import { GuestGate } from "@/features/auth/gates";
import { LoginPage } from "@/features/auth/login-page";

export default function Page() {
  return (
    <GuestGate>
      <LoginPage />
    </GuestGate>
  );
}
