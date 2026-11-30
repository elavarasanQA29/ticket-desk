"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell/app-shell";
import { ProtectedGate } from "@/features/auth/gates";

/** Everything behind login: sidebar + top bar around the page. */
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <ProtectedGate>
      <AppShell>{children}</AppShell>
    </ProtectedGate>
  );
}
