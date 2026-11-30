"use client";

import { useQuery } from "@tanstack/react-query";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ApiRequestError } from "@/lib/api";
import { withSearch } from "@/lib/navigation";
import { ProtectedErrorRoute } from "@/routes/protected-error";
import { meQuery, safeNext } from "./me";

const isUnauthenticated = (error: Error | null) =>
  error instanceof ApiRequestError && error.status === 401;

/**
 * Wraps the logged-in app: loads /api/me first (so `useMe()` always has data inside), sends
 * logged-out people to /login?next=… and shows an error page if the user can't be loaded.
 */
export function ProtectedGate({ children }: { children: ReactNode }) {
  const me = useQuery(meQuery);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const loggedOut = isUnauthenticated(me.error);

  useEffect(() => {
    if (!loggedOut) return;
    const next = withSearch(pathname, search);
    router.replace(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
  }, [loggedOut, pathname, search, router]);

  if (me.isPending || loggedOut) return null;
  if (me.isError) {
    return <ProtectedErrorRoute error={me.error} onRetry={() => void me.refetch()} />;
  }
  return children;
}

/** Wraps /login: people who are already logged in go straight to the app. */
export function GuestGate({ children }: { children: ReactNode }) {
  const me = useQuery(meQuery);
  const router = useRouter();
  const next = useSearchParams().get("next");

  useEffect(() => {
    if (me.isSuccess) router.replace(safeNext(next));
  }, [me.isSuccess, next, router]);

  // Keep the form mounted when a background recheck follows an unauthenticated response.
  if ((me.isPending && !me.isFetched) || me.isSuccess) return null;
  return children;
}
