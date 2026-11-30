import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import {
  DEFAULT_STATUS_NAMES,
  STATUS_NAME_MAX,
  statusNamesResponseSchema,
  TICKET_STATUSES,
  updateStatusNamesBodySchema,
  type MeResponse,
  type StatusNames,
} from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isAdmin, useMe } from "@/features/auth/me";
import { STATUS_META } from "@/features/board/ticket-meta";
import { apiPatch } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";
import { SettingsNav } from "./settings-nav";

/** `/settings/columns` — Admins rename the four board columns for the whole organization. */
export function ColumnsPage() {
  const { role, statusNames } = useMe();
  const queryClient = useQueryClient();
  const [names, setNames] = useState<StatusNames>(statusNames);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (body: { statusNames: StatusNames }) =>
      apiPatch("/api/settings/status-names", statusNamesResponseSchema, body),
    onSuccess: (res) => {
      // Every screen reads the names from /api/me, so updating it renames columns everywhere.
      queryClient.setQueryData<MeResponse>(queryKeys.me, (old) =>
        old ? { ...old, statusNames: res.statusNames } : old,
      );
      setNames(res.statusNames);
      toast.success("Column names saved.");
    },
    onError: (err) => {
      toast.error(err.message);
    },
  });

  if (!isAdmin(role)) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-24 text-center">
        <ShieldAlert className="size-6 text-muted-foreground" aria-hidden />
        <h1 className="text-lg font-semibold tracking-tight">Admins only</h1>
        <p className="text-muted-foreground">Only admins can rename board columns.</p>
      </div>
    );
  }

  const unchanged = TICKET_STATUSES.every((s) => names[s].trim() === statusNames[s]);
  const isDefault = TICKET_STATUSES.every((s) => names[s].trim() === DEFAULT_STATUS_NAMES[s]);

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (save.isPending) return;
    const parsed = updateStatusNamesBodySchema.safeParse({ statusNames: names });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the names.");
      return;
    }
    setError(null);
    save.mutate(parsed.data);
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-6 py-8">
      <div>
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          Settings
        </p>
        <h1 className="text-xl font-semibold tracking-tight">Columns</h1>
      </div>
      <SettingsNav />

      <form
        onSubmit={submit}
        aria-label="Column names"
        aria-describedby={error ? "columns-error" : undefined}
        className="flex flex-col gap-4 rounded-card border bg-surface p-4"
      >
        <p className="text-sm text-muted-foreground">
          Rename the board columns. The new names show on every project, for everyone. Tickets stay
          where they are.
        </p>
        {TICKET_STATUSES.map((status, i) => (
          <div key={status} className="flex flex-col gap-1.5">
            <Label htmlFor={`column-name-${status}`} className="flex items-center gap-2">
              <span className={cn("size-2 rounded-full", STATUS_META[status].dot)} aria-hidden />
              Column {i + 1}
              <span className="font-normal text-muted-foreground">
                (default: {DEFAULT_STATUS_NAMES[status]})
              </span>
            </Label>
            <Input
              id={`column-name-${status}`}
              value={names[status]}
              maxLength={STATUS_NAME_MAX}
              onChange={(e) => {
                setNames({ ...names, [status]: e.target.value });
                if (error) setError(null);
              }}
            />
          </div>
        ))}
        {error ? (
          <p id="columns-error" role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={isDefault || save.isPending}
            onClick={() => {
              setNames({ ...DEFAULT_STATUS_NAMES });
              setError(null);
            }}
          >
            Reset to defaults
          </Button>
          <Button type="submit" disabled={unchanged || save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </div>
  );
}
