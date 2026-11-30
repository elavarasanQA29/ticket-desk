import { queryOptions, useQuery } from "@tanstack/react-query";
import { Inbox } from "lucide-react";
import Link from "next/link";
import { myWorkResponseSchema, TICKET_STATUSES, type TicketCard } from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import {
  dueState,
  formatDueDate,
  PRIORITY_META,
  STATUS_META,
  TYPE_META,
} from "@/features/board/ticket-meta";
import { useMe } from "@/features/auth/me";
import { ticketPath } from "@/features/ticket/ticket-utils";
import { apiGet } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

const myWorkQuery = queryOptions({
  queryKey: queryKeys.myWork,
  queryFn: ({ signal }) => apiGet("/api/my-work", myWorkResponseSchema, { signal }),
  select: (data) => data.tickets,
});

/** `/my-work` — tickets assigned to me across projects, grouped by status (spec §5.4). */
export function MyWorkRoute() {
  const work = useQuery(myWorkQuery);
  const { statusNames } = useMe();

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
      <h1 className="text-lg font-semibold tracking-tight">My work</h1>
      {work.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading my work">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-11 w-full rounded-card" />
          ))}
        </div>
      ) : work.isError ? (
        <ErrorState
          title="Couldn't load your tickets"
          error={work.error}
          onRetry={() => void work.refetch()}
        />
      ) : work.data.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-card border border-dashed px-6 py-12 text-center">
          <Inbox className="size-6 text-muted-foreground" aria-hidden />
          <p className="text-muted-foreground">Nothing assigned to you. Enjoy the calm.</p>
        </div>
      ) : (
        TICKET_STATUSES.map((status) => {
          const tickets = work.data.filter((t) => t.status === status);
          if (tickets.length === 0) return null;
          const meta = STATUS_META[status];
          return (
            <section
              key={status}
              aria-labelledby={`my-work-${status}`}
              className="flex flex-col gap-2"
            >
              <h2
                id={`my-work-${status}`}
                className="flex items-center gap-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase"
              >
                <span className={cn("size-2 rounded-full", meta.dot)} aria-hidden />
                {statusNames[status]}
                <span className="font-normal">{tickets.length}</span>
              </h2>
              <ul className="flex flex-col divide-y rounded-card border bg-surface">
                {tickets.map((t) => (
                  <li key={t.id}>
                    <MyWorkRow ticket={t} />
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}

function MyWorkRow({ ticket }: { ticket: TicketCard }) {
  const type = TYPE_META[ticket.type];
  const priority = PRIORITY_META[ticket.priority];
  const due = ticket.dueDate ? dueState(ticket.dueDate, ticket.status === "done") : null;
  return (
    <Link
      href={ticketPath(ticket.key)}
      className="flex min-h-11 items-center gap-3 px-3 py-2 transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
    >
      <type.icon className={cn("size-4 shrink-0", type.color)} aria-label={type.label} />
      <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">{ticket.key}</span>
      <span className="min-w-0 flex-1 truncate">{ticket.title}</span>
      {ticket.dueDate ? (
        <span
          className={cn(
            "shrink-0 rounded-sm px-1.5 text-xs",
            due === "overdue" && "bg-due-overdue-bg text-due-overdue",
            due === "soon" && "bg-due-soon-bg text-due-soon",
            due === "normal" && "text-muted-foreground",
          )}
        >
          {due === "overdue" ? "Overdue · " : ""}
          {formatDueDate(ticket.dueDate)}
        </span>
      ) : null}
      <priority.icon
        className={cn("size-4 shrink-0", priority.color)}
        aria-label={`${priority.label} priority`}
      />
    </Link>
  );
}
