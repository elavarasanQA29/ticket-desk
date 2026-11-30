"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { useSyncExternalStore, type ReactNode } from "react";
import { ThemeProvider } from "@/components/theme-provider";
import { ThemedToaster } from "@/components/themed-toaster";
import { queryClient } from "@/lib/query-client";

const subscribe = () => () => {};

/**
 * The app renders in the browser only (like the SPA it was): every screen needs the logged-in
 * user from /api/me first, and the UI reads localStorage (theme, sidebar, last project) while
 * rendering. The server sends the shell; the client renders the rest.
 */
export function Providers({ children }: { children: ReactNode }) {
  const mounted = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  if (!mounted) return null;
  return (
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        {children}
        <ThemedToaster />
      </QueryClientProvider>
    </ThemeProvider>
  );
}
