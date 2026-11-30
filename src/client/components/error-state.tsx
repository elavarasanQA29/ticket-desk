import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Inline error for a list or screen that failed to load, with a Retry button. */
export function ErrorState({
  title,
  error,
  onRetry,
}: {
  title: string;
  error: unknown;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-16 text-center"
    >
      <CircleAlert className="size-6 text-destructive" aria-hidden />
      <h2 className="font-semibold">{title}</h2>
      <p className="text-muted-foreground">
        {error instanceof Error ? error.message : "Something went wrong."}
      </p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Retry
      </Button>
    </div>
  );
}
