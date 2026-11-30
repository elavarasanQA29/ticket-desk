import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Full-page "not found" (app/not-found.tsx) or "something went wrong" (app/error.tsx). */
export function RootErrorRoute({ notFound = false }: { notFound?: boolean }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-start justify-center gap-4 px-6">
      <h1 className="text-xl font-semibold tracking-tight">
        {notFound ? "Page not found" : "Something went wrong"}
      </h1>
      <p className="text-muted-foreground">
        {notFound
          ? "That page doesn't exist."
          : "An unexpected error happened. Try reloading the page."}
      </p>
      <Button asChild variant="outline">
        <Link href="/">Go home</Link>
      </Button>
    </main>
  );
}
