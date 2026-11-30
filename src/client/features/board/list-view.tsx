import Link from "next/link";
import {
  TICKET_STATUSES,
  type BoardResponse,
  type Project,
  type TicketCard,
} from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMe } from "@/features/auth/me";
import { markOpenedFromBoard, useSearch, withSearch } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { LIST_SORT_LABELS, LIST_SORTS, sortTickets, type ListSort } from "./list-sort";
import { ArchiveLink } from "./archive-link";
import { isPendingCard } from "./queries";
import {
  dueState,
  formatDueDate,
  LABEL_CLASSES,
  PRIORITY_META,
  STATUS_META,
  TYPE_META,
} from "./ticket-meta";

const MAX_LABELS = 2;

export function ListSortSelect({
  sort,
  onChange,
}: {
  sort: ListSort;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={sort} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label="Sort tickets" className="bg-surface">
        <span className="text-muted-foreground">Sort:</span>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        {LIST_SORTS.map((value) => (
          <SelectItem key={value} value={value}>
            {LIST_SORT_LABELS[value]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** The board's tickets as rows, grouped by status. A row opens the ticket panel. */
export function ListView({
  project,
  board,
  sort,
}: {
  project: Project;
  board: BoardResponse;
  sort: ListSort;
}) {
  const { statusNames } = useMe();
  const empty = TICKET_STATUSES.every((s) => board.columns[s].length === 0);

  return (
    <div className="flex flex-col gap-6 p-4">
      {empty && board.doneHiddenCount === 0 ? (
        <p className="text-muted-foreground">
          No tickets yet. Press <kbd className="font-mono font-semibold text-foreground">C</kbd> to
          create one.
        </p>
      ) : null}
      {TICKET_STATUSES.map((status) => {
        const tickets = sortTickets(board.columns[status], sort);
        const meta = STATUS_META[status];
        const headingId = `list-heading-${status}`;
        return (
          <section key={status} aria-labelledby={headingId} className="flex flex-col gap-2">
            <h2
              id={headingId}
              className="flex items-center gap-2 text-xs font-semibold tracking-wide uppercase"
            >
              <span className={cn("size-2 rounded-full", meta.dot)} aria-hidden />
              {statusNames[status]}
              <span className="font-normal text-muted-foreground">{tickets.length}</span>
            </h2>
            {tickets.length > 0 ? (
              <ul className="flex flex-col divide-y rounded-card border bg-surface">
                {tickets.map((t) => (
                  <li key={t.id}>
                    <ListRow ticket={t} projectKey={project.key} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="rounded-card border border-dashed px-3 py-2.5 text-muted-foreground">
                No tickets
              </p>
            )}
            {status === "done" && board.doneHiddenCount > 0 ? (
              <ArchiveLink projectKey={project.key} count={board.doneHiddenCount} />
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

const DUE_CLASSES = {
  overdue: "bg-due-overdue-bg text-due-overdue",
  soon: "bg-due-soon-bg text-due-soon",
  normal: "text-muted-foreground",
} as const;

function ListRow({ ticket, projectKey }: { ticket: TicketCard; projectKey: string }) {
  const search = useSearch();
  const type = TYPE_META[ticket.type];
  const priority = PRIORITY_META[ticket.priority];
  const pending = isPendingCard(ticket.id);
  const due = ticket.dueDate ? dueState(ticket.dueDate, ticket.status === "done") : null;
  const extraLabels = ticket.labels.length - MAX_LABELS;

  const content = (
    <>
      <type.icon className={cn("size-4 shrink-0", type.color)} aria-label={type.label} />
      <span className="w-16 shrink-0 font-mono text-xs text-muted-foreground">
        {pending ? "Saving…" : ticket.key}
      </span>
      <span className="min-w-0 flex-1 truncate" title={ticket.title}>
        {ticket.title}
      </span>
      <span className="hidden shrink-0 items-center gap-1 md:flex">
        {ticket.labels.slice(0, MAX_LABELS).map((label) => (
          <span
            key={label.id}
            className={cn(
              "max-w-28 truncate rounded-sm px-1.5 py-px text-[11px] font-medium",
              LABEL_CLASSES[label.color],
            )}
          >
            {label.name}
          </span>
        ))}
        {extraLabels > 0 ? (
          <span
            className="text-[11px] text-muted-foreground"
            title={ticket.labels
              .slice(MAX_LABELS)
              .map((l) => l.name)
              .join(", ")}
          >
            +{extraLabels}
          </span>
        ) : null}
      </span>
      {ticket.dueDate && due ? (
        <span className={cn("shrink-0 rounded-sm px-1.5 text-xs", DUE_CLASSES[due])}>
          <span className="sr-only">{due === "overdue" ? "Overdue, due" : "Due"}</span>
          {formatDueDate(ticket.dueDate)}
        </span>
      ) : null}
      <priority.icon
        className={cn("size-4 shrink-0", priority.color)}
        aria-label={`${priority.label} priority`}
      />
      <span className="flex w-6 shrink-0 justify-center">
        {ticket.assignee ? (
          <span title={`Assigned to ${ticket.assignee.name}`}>
            <UserAvatar user={ticket.assignee} className="size-6 text-[10px]" />
            <span className="sr-only">Assigned to {ticket.assignee.name}</span>
          </span>
        ) : null}
      </span>
    </>
  );

  const rowClass = "flex min-h-11 items-center gap-3 px-3 py-2";
  if (pending) {
    return (
      <div className={cn(rowClass, "opacity-60")} aria-label={`${ticket.title} (saving)`}>
        {content}
      </div>
    );
  }
  return (
    <Link
      href={withSearch(`/p/${projectKey}/t/${ticket.key}`, search)}
      onClick={() => {
        markOpenedFromBoard(`/p/${projectKey}/t/${ticket.key}`);
      }}
      // The ticket panel returns focus here when it closes.
      data-ticket-key={ticket.key}
      className={cn(
        rowClass,
        "transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset",
      )}
    >
      {content}
    </Link>
  );
}
