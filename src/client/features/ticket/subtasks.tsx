import { Plus } from "lucide-react";
import { useState } from "react";
import Link from "next/link";
import { ticketTitleSchema, type TicketDetail } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { isPendingCard } from "@/features/board/queries";
import { carryPanelMode, useSearch, withSearch } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { useCreateSubtask, type useSetStatus } from "./queries";
import { ticketPath } from "./ticket-utils";

/** Subtasks list with inline add (Enter = add and keep typing, Esc = close). */
export function Subtasks({
  ticket,
  setStatus,
}: {
  ticket: TicketDetail;
  setStatus: ReturnType<typeof useSetStatus>;
}) {
  const search = useSearch();
  const create = useCreateSubtask(ticket);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const list = ticket.subtaskList;
  const done = list.filter((s) => s.status === "done").length;

  function submit() {
    const parsed = ticketTitleSchema.safeParse(title);
    if (!parsed.success) return;
    create.mutate({ title: parsed.data, tempId: `pending:${crypto.randomUUID()}` });
    setTitle("");
  }

  return (
    <section aria-labelledby="subtasks-heading" className="flex flex-col gap-1">
      <div className="flex items-center gap-2 px-2">
        <h3 id="subtasks-heading" className="text-sm font-semibold">
          Subtasks
        </h3>
        {list.length > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {done}/{list.length}
            <span className="sr-only"> done</span>
          </span>
        ) : null}
      </div>

      {list.length > 0 ? (
        <ul className="flex flex-col">
          {list.map((s) => {
            const pending = isPendingCard(s.id);
            return (
              <li
                key={s.id}
                className={cn(
                  "flex min-h-8 items-center gap-2 rounded-md px-2 hover:bg-accent",
                  pending && "opacity-60",
                )}
              >
                <Checkbox
                  checked={s.status === "done"}
                  disabled={pending}
                  aria-label={`Mark ${s.key || s.title} as ${s.status === "done" ? "not done" : "done"}`}
                  onCheckedChange={(checked) => {
                    setStatus.mutate({ ticket: s, status: checked === true ? "done" : "todo" });
                  }}
                />
                {pending ? (
                  <span className="truncate">{s.title}</span>
                ) : (
                  <Link
                    href={withSearch(ticketPath(s.key), search)}
                    onClick={() => {
                      carryPanelMode(ticketPath(s.key));
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <span className="shrink-0 font-mono text-xs text-muted-foreground">
                      {s.key}
                    </span>
                    <span
                      className={cn(
                        "truncate",
                        s.status === "done" && "text-muted-foreground line-through",
                      )}
                    >
                      {s.title}
                    </span>
                  </Link>
                )}
                {pending ? (
                  <span className="ml-auto text-xs text-muted-foreground">Saving…</span>
                ) : s.assignee ? (
                  <span className="ml-auto" title={`Assigned to ${s.assignee.name}`}>
                    <UserAvatar user={s.assignee} className="size-5 text-[9px]" />
                    <span className="sr-only">Assigned to {s.assignee.name}</span>
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}

      {adding ? (
        <input
          autoFocus
          aria-label="New subtask title"
          placeholder="Subtask title, then Enter"
          data-esc-local
          value={title}
          maxLength={200}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setAdding(false);
              setTitle("");
            }
          }}
          onBlur={() => {
            if (!title.trim()) setAdding(false);
          }}
          className="mx-2 h-8 rounded-input border bg-surface px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <Button
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          onClick={() => {
            setAdding(true);
          }}
        >
          <Plus aria-hidden />
          Add subtask
        </Button>
      )}
    </section>
  );
}
