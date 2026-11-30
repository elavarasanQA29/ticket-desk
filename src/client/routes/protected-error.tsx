import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { logOut } from "@/features/auth/me";
import { ApiRequestError } from "@/lib/api";
import { queryClient } from "@/lib/query-client";

/** Shown when the protected layout can't load the current user (no access, server down). */
export function ProtectedErrorRoute({ error, onRetry }: { error: Error; onRetry: () => void }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const noAccess = error instanceof ApiRequestError && error.status === 403;

  async function handleLogOut() {
    setPending(true);
    try {
      await logOut();
    } finally {
      setPending(false);
    }
    router.replace("/login");
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 px-6">
      <h1 className="text-xl font-semibold tracking-tight">
        {noAccess ? "No access to this workspace" : "Couldn't load the app"}
      </h1>
      <p className="text-muted-foreground">
        {noAccess
          ? "Your account isn't a member of this workspace any more. Ask an admin for a new invite."
          : error.message || "Something went wrong."}
      </p>
      <div className="flex gap-2">
        {noAccess ? null : (
          <Button
            variant="outline"
            onClick={() => {
              queryClient.clear();
              onRetry();
            }}
          >
            Retry
          </Button>
        )}
        <Button variant="ghost" disabled={pending} onClick={() => void handleLogOut()}>
          Log out
        </Button>
      </div>
    </main>
  );
}
