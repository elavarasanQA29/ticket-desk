import { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
import { meResponseSchema, type Role } from "@shared/schemas";
import { apiGet } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { queryClient } from "@/lib/query-client";
import { queryKeys } from "@/lib/query-keys";

export const meQuery = queryOptions({
  queryKey: queryKeys.me,
  queryFn: ({ signal }) => apiGet("/api/me", meResponseSchema, { signal }),
  staleTime: 5 * 60_000,
});

/** The logged-in user, organization and role. Only use inside the protected layout. */
export function useMe() {
  return useSuspenseQuery(meQuery).data;
}

export function isAdmin(role: Role) {
  return role === "owner" || role === "admin";
}

/** Only allow same-site paths as a post-login target. */
export function safeNext(next: string | null): string {
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

/** End this session (or every session of this user) and forget all cached data. */
export async function logOut({ everywhere = false } = {}) {
  if (everywhere) await authClient.revokeSessions();
  await authClient.signOut();
  queryClient.clear();
}
