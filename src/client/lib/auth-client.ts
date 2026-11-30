import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Better Auth client. Same origin, so it talks to /api/auth/* on this app. */
export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [organizationClient()],
});

/**
 * Better Auth client calls resolve to `{ data, error }`. This throws the error (so TanStack Query
 * and our toasts see it) and returns the data.
 */
export async function unwrap<T>(
  promise: Promise<{ data: T; error: null } | { data: null; error: { message?: string } }>,
): Promise<NonNullable<T>> {
  const result = await promise;
  if (result.error) throw new Error(result.error.message ?? "Something went wrong. Try again.");
  if (result.data == null) throw new Error("The server sent an empty response. Try again.");
  return result.data;
}
