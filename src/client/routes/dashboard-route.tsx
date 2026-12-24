import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import {
  dashboardResponseSchema,
  dashboardTicketsResponseSchema,
  TICKET_STATUSES,
  type DashboardResponse,
  type DashboardTicketsResponse,
  type StatusNames,
} from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useMe } from "@/features/auth/me";
import {
  dueState,
  formatDueDate,
  PRIORITY_META,
  STATUS_META,
  TYPE_META,
} from "@/features/board/ticket-meta";
import { formatDateTime, formatRelative, ticketPath } from "@/features/ticket/ticket-utils";
import { apiGet } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { cn } from "@/lib/utils";

const periods = ["Today", "This week", "This month"] as const;
type Period = (typeof periods)[number];
type DashboardActivity = DashboardResponse["activity"][number];

function describeActivity(event: DashboardActivity, names: StatusNames) {
  switch (event.action) {
    case "created":
      return "created this ticket";
    case "commented":
      return "commented";
    case "comment_deleted":
      return "removed a comment";
    case "attached":
      return "attached a file";
    case "attachment_deleted":
      return "removed an attachment";
    case "deleted":
      return "archived this ticket";
    case "restored":
      return "restored this ticket";
    case "updated":
      if (event.field === "status" && event.newStatus) return `moved to ${names[event.newStatus]}`;
      return event.field ? `updated the ${event.field.replace("_", " ")}` : "updated this ticket";
  }
}

/** Calendar boundaries follow the viewer's local time, including DST changes. */
function useDashboardRange(period: Period) {
  const [today, setToday] = useState(() => new Date());
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const tomorrow = new Date(start);
  const end = tomorrow.setDate(tomorrow.getDate() + 1);
  if (period === "This week") start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  if (period === "This month") start.setDate(1);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setToday(new Date());
    }, end - Date.now());
    return () => {
      window.clearTimeout(timer);
    };
  }, [end]);

  return { start: start.getTime(), end };
}

export function DashboardRoute() {
  const [period, setPeriod] = useState<Period>("Today");
  const { start, end } = useDashboardRange(period);
  const { statusNames } = useMe();
  const dashboard = useQuery({
    queryKey: queryKeys.dashboard(start, end),
    queryFn: ({ signal }) =>
      apiGet(`/api/dashboard?start=${start}&end=${end}`, dashboardResponseSchema, { signal }),
    staleTime: 0,
  });

  return (
    <div className="mx-auto flex max-w-[100rem] flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
        <p className="mt-1 text-sm text-muted-foreground">All active projects</p>
      </header>
      <section aria-labelledby="tickets-updated" className="min-w-0 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="tickets-updated"
            className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Tickets updated
          </h2>
          <div
            role="group"
            aria-label="Date range"
            className="flex w-fit rounded-md border bg-surface p-0.5"
          >
            {periods.map((option) => (
              <Button
                key={option}
                size="sm"
                variant="ghost"
                aria-pressed={option === period}
                className={cn(
                  "text-muted-foreground",
                  option === period && "bg-accent text-foreground hover:bg-accent",
                )}
                onClick={() => {
                  setPeriod(option);
                }}
              >
                {option}
              </Button>
            ))}
          </div>
        </div>
        {dashboard.isPending ? (
          <div
            aria-busy="true"
            aria-label="Loading dashboard"
            className="grid grid-cols-2 gap-3 sm:grid-cols-4"
          >
            {TICKET_STATUSES.map((status) => (
              <Skeleton key={status} className="h-24 rounded-card sm:h-28" />
            ))}
          </div>
        ) : dashboard.isError ? (
          <ErrorState
            title="Couldn't load the dashboard"
            error={dashboard.error}
            onRetry={() => void dashboard.refetch()}
          />
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {TICKET_STATUSES.map((status) => (
              <div
                key={status}
                className="min-h-24 min-w-0 rounded-card border bg-surface p-3 sm:min-h-28 sm:p-4"
              >
                <dt className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                  <span
                    aria-hidden
                    className={cn("size-2 shrink-0 rounded-full", STATUS_META[status].dot)}
                  />
                  <span className="min-w-0 wrap-break-word">{statusNames[status]}</span>
                </dt>
                <dd className="mt-2 text-3xl font-semibold tracking-tight tabular-nums sm:text-4xl">
                  {dashboard.data.counts[status]}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>
      <DashboardTicketSection view="urgent" />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <DashboardTicketSection view="all" />
        <section aria-labelledby="recent-activity" className="min-w-0 space-y-2">
          <h2
            id="recent-activity"
            className="flex min-h-8 items-center text-xs font-semibold tracking-wide text-muted-foreground uppercase"
          >
            Recent activity
          </h2>
          {dashboard.isPending ? (
            <div aria-busy="true" aria-label="Loading recent activity">
              <Skeleton className="h-11 rounded-card" />
            </div>
          ) : dashboard.isError ? (
            <p className="rounded-card border border-dashed p-3 text-sm text-muted-foreground">
              Recent activity is unavailable. Retry from Tickets updated.
            </p>
          ) : (
            <RecentActivityList activity={dashboard.data.activity} statusNames={statusNames} />
          )}
        </section>
      </div>
    </div>
  );
}

function RecentActivityList({
  activity,
  statusNames,
}: {
  activity: DashboardActivity[];
  statusNames: StatusNames;
}) {
  if (activity.length === 0) {
    return (
      <p className="rounded-card border border-dashed p-6 text-center text-muted-foreground">
        No ticket activity in this period.
      </p>
    );
  }

  return (
    <ul className="divide-y rounded-card border bg-surface">
      {activity.map((event) => {
        const type = TYPE_META[event.ticketType];
        return (
          <li key={event.id}>
            <Link
              href={ticketPath(event.ticketKey)}
              className="flex min-h-11 items-center gap-3 px-3 py-2 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
            >
              <type.icon aria-label={type.label} className={cn("size-4 shrink-0", type.color)} />
              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                {event.ticketKey}
              </span>
              <span className="min-w-0">
                <span className="block truncate">{event.ticketTitle}</span>
                <span className="text-xs text-muted-foreground">
                  {event.actorName} {describeActivity(event, statusNames)} ·{" "}
                  <time
                    dateTime={new Date(event.createdAt).toISOString()}
                    title={formatDateTime(event.createdAt)}
                  >
                    {formatRelative(event.createdAt)}
                  </time>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function DashboardTicketSection({ view }: { view: "all" | "urgent" }) {
  const [page, setPage] = useState(1);
  const { statusNames } = useMe();
  const { data, isPending, isError, error, refetch } = useQuery({
    queryKey: queryKeys.dashboardTickets(view, page),
    queryFn: ({ signal }) =>
      apiGet(`/api/dashboard/tickets?view=${view}&page=${page}`, dashboardTicketsResponseSchema, {
        signal,
      }),
    staleTime: 0,
  });
  const urgent = view === "urgent";
  const title = urgent ? "Needs attention" : "All tickets";
  const headingId = `dashboard-${view}`;

  return (
    <section aria-labelledby={headingId} className="min-w-0 space-y-2">
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h2
          id={headingId}
          className="text-xs font-semibold tracking-wide text-muted-foreground uppercase"
        >
          {title}
        </h2>
        {!urgent && (page > 1 || data?.hasMore) ? (
          <div className="flex items-center gap-2" aria-label="Ticket pages" role="group">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 1}
              onClick={() => {
                setPage(page - 1);
              }}
            >
              Previous
            </Button>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              Page {page}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={!data?.hasMore}
              onClick={() => {
                setPage(page + 1);
              }}
            >
              Next
            </Button>
          </div>
        ) : null}
      </div>
      {isPending ? (
        <div
          aria-busy="true"
          aria-label={urgent ? "Loading urgent tickets" : "Loading all tickets"}
        >
          <Skeleton className="h-11 rounded-card" />
        </div>
      ) : isError ? (
        <ErrorState
          title={urgent ? "Couldn't load urgent tickets" : "Couldn't load all tickets"}
          error={error}
          onRetry={() => void refetch()}
        />
      ) : data.tickets.length ? (
        <ul className="divide-y rounded-card border bg-surface">
          {data.tickets.map((ticket) => (
            <li key={ticket.id}>
              <DashboardTicketRow ticket={ticket} statusNames={statusNames} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-card border border-dashed p-3 text-sm text-muted-foreground">
          {urgent ? "No open urgent tickets across active projects." : "No tickets on this page."}
        </p>
      )}
    </section>
  );
}

function DashboardTicketRow({
  ticket,
  statusNames,
}: {
  ticket: DashboardTicketsResponse["tickets"][number];
  statusNames: StatusNames;
}) {
  const type = TYPE_META[ticket.type];
  const priority = PRIORITY_META[ticket.priority];
  const status = STATUS_META[ticket.status];
  const due = ticket.dueDate ? dueState(ticket.dueDate, ticket.status === "done") : null;
  return (
    <Link
      href={ticketPath(ticket.key)}
      className="flex min-h-12 flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
    >
      <span className="flex min-w-0 flex-[1_1_13rem] items-center gap-2">
        <type.icon className={cn("size-4 shrink-0", type.color)} aria-label={type.label} />
        <span className="shrink-0 font-mono text-xs text-muted-foreground">{ticket.key}</span>
        <span className="min-w-0 truncate">{ticket.title}</span>
      </span>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>{ticket.assigneeName ?? "Unassigned"}</span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn("size-2 shrink-0 rounded-full", status.dot)} />
          {statusNames[ticket.status]}
        </span>
        {ticket.dueDate ? (
          <span
            className={cn(
              "rounded-sm px-1.5",
              due === "overdue" && "bg-due-overdue-bg text-due-overdue",
              due === "soon" && "bg-due-soon-bg text-due-soon",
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
      </span>
    </Link>
  );
}
