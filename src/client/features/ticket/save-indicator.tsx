import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { queryKeys } from "@/lib/query-keys";

const SAVED_MS = 1500;

/**
 * "Saving…" while any save of this ticket is in flight (or the description is waiting to save),
 * then "Saved ✓" for 1.5 s after the last one succeeds.
 */
export function SaveIndicator({ ticketId, waiting }: { ticketId: string; waiting: boolean }) {
  const qc = useQueryClient();
  const saving = useIsMutating({ mutationKey: queryKeys.ticketSave(ticketId) }) > 0 || waiting;
  const [saved, setSaved] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const unsubscribe = qc.getMutationCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      const key = event.mutation.options.mutationKey;
      if (key?.[0] !== "ticket-save" || key[1] !== ticketId) return;
      setSaved(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        setSaved(false);
      }, SAVED_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer.current);
    };
  }, [qc, ticketId]);

  return (
    <span role="status" aria-live="polite" className="text-xs text-muted-foreground">
      {saving ? (
        "Saving…"
      ) : saved ? (
        <span className="inline-flex items-center gap-1">
          Saved <Check className="size-3.5 text-status-done" aria-hidden />
        </span>
      ) : null}
    </span>
  );
}
