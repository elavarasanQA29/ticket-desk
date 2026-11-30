import { queryOptions, useQuery } from "@tanstack/react-query";
import { History } from "lucide-react";
import type { ReactNode } from "react";
import {
  activityResponseSchema,
  ticketPrioritySchema,
  ticketStatusSchema,
  ticketTypeSchema,
  type ActivityDto,
  type StatusNames,
  type TicketDetail,
} from "@shared/schemas";
import { ErrorState } from "@/components/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { UserAvatar } from "@/components/user-avatar";
import { useMe } from "@/features/auth/me";
import { labelsQuery, membersQuery } from "@/features/board/queries";
import { formatDueDate, PRIORITY_META, TYPE_META } from "@/features/board/ticket-meta";
import { apiGet } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";
import { formatDateTime, formatRelative } from "./ticket-utils";

const activityQuery = (ticketId: string) =>
  queryOptions({
    queryKey: queryKeys.activity(ticketId),
    queryFn: ({ signal }) =>
      apiGet(`/api/tickets/${ticketId}/activity`, activityResponseSchema, { signal }),
  });

/** Turns ids in history rows into names. */
type Names = {
  user: (id: unknown) => string;
  label: (id: unknown) => string;
  ticket: (id: unknown) => string;
  status: StatusNames;
};

const B = ({ children }: { children: ReactNode }) => (
  <strong className="font-medium text-foreground">{children}</strong>
);

const str = (v: unknown) => (typeof v === "string" ? v : null);
const fileName = (v: unknown) =>
  typeof v === "object" && v !== null && "fileName" in v && typeof v.fileName === "string"
    ? v.fileName
    : "a file";
/** Key name of a ticket created through POST /api/v1/tickets, else null. */
const apiCreationName = ({ action, newValue }: ActivityDto) =>
  action === "created" &&
  typeof newValue === "object" &&
  newValue !== null &&
  "apiKeyName" in newValue
    ? str(newValue.apiKeyName)
    : null;
const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);

const statusLabel = (value: unknown, names: StatusNames) => {
  const s = ticketStatusSchema.safeParse(value);
  return s.success ? names[s.data] : "unknown";
};

const enumLabel = (value: unknown, kind: "priority" | "type") => {
  if (kind === "priority") {
    const p = ticketPrioritySchema.safeParse(value);
    return p.success ? PRIORITY_META[p.data].label : "unknown";
  }
  const t = ticketTypeSchema.safeParse(value);
  return t.success ? TYPE_META[t.data].label : "unknown";
};

/** "changed priority from **High** to **Urgent**" */
function fromTo(what: string, from: string, to: string) {
  return (
    <>
      changed {what} from <B>{from}</B> to <B>{to}</B>
    </>
  );
}

/** The sentence after the actor's name. */
function describe(a: ActivityDto, n: Names): ReactNode {
  switch (a.action) {
    case "created":
      return "created this ticket";
    case "commented":
      return "commented";
    case "comment_deleted":
      return "deleted a comment";
    case "attached":
      return (
        <>
          attached <B>{fileName(a.newValue)}</B>
        </>
      );
    case "attachment_deleted":
      return (
        <>
          removed the attachment <B>{fileName(a.oldValue)}</B>
        </>
      );
    case "deleted":
      return "deleted this ticket";
    case "restored":
      return "restored this ticket";
    case "updated":
      break;
  }

  const from = a.oldValue;
  const to = a.newValue;
  switch (a.field) {
    case "status":
      return fromTo("status", statusLabel(from, n.status), statusLabel(to, n.status));
    case "priority":
      return fromTo("priority", enumLabel(from, "priority"), enumLabel(to, "priority"));
    case "type":
      return fromTo("type", enumLabel(from, "type"), enumLabel(to, "type"));
    case "title":
      return (
        <>
          changed the title to <B>{str(to) ?? ""}</B>
        </>
      );
    case "description":
      return "updated the description";
    case "assignee":
      if (to === null) {
        return (
          <>
            unassigned <B>{n.user(from)}</B>
          </>
        );
      }
      return from === null ? (
        <>
          assigned this to <B>{n.user(to)}</B>
        </>
      ) : (
        fromTo("the assignee", n.user(from), n.user(to))
      );
    case "reporter":
      return fromTo("the reporter", n.user(from), n.user(to));
    case "due_date": {
      const f = str(from);
      const t = str(to);
      if (!t) return f ? "removed the due date" : "changed the due date";
      return f ? (
        fromTo("the due date", formatDueDate(f), formatDueDate(t))
      ) : (
        <>
          set the due date to <B>{formatDueDate(t)}</B>
        </>
      );
    }
    case "parent":
      if (to === null) {
        return (
          <>
            removed the parent <B>{n.ticket(from)}</B>
          </>
        );
      }
      return from === null ? (
        <>
          set the parent to <B>{n.ticket(to)}</B>
        </>
      ) : (
        fromTo("the parent", n.ticket(from), n.ticket(to))
      );
    case "labels": {
      const before = new Set(ids(from));
      const after = new Set(ids(to));
      const added = [...after].filter((id) => !before.has(id)).map(n.label);
      const removed = [...before].filter((id) => !after.has(id)).map(n.label);
      const list = (names: string[]) =>
        names.map((name, i) => (
          <span key={`${name}-${i}`}>
            {i > 0 ? ", " : ""}
            <B>{name}</B>
          </span>
        ));
      return (
        <>
          {added.length > 0 ? (
            <>
              added {added.length === 1 ? "label" : "labels"} {list(added)}
            </>
          ) : null}
          {added.length > 0 && removed.length > 0 ? " and " : null}
          {removed.length > 0 ? (
            <>
              removed {removed.length === 1 ? "label" : "labels"} {list(removed)}
            </>
          ) : null}
          {added.length === 0 && removed.length === 0 ? "changed the labels" : null}
        </>
      );
    }
    case null:
      return "updated this ticket";
  }
}

/** History tab: every change to the ticket as one readable line, newest first. */
export function HistoryTab({ ticket }: { ticket: TicketDetail }) {
  const history = useQuery(activityQuery(ticket.id));
  const members = useQuery(membersQuery);
  const labels = useQuery(labelsQuery(ticket.projectId));
  const { statusNames } = useMe();

  if (history.isPending) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading history">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-2">
            <Skeleton className="size-5 rounded-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ))}
      </div>
    );
  }
  if (history.isError) {
    return (
      <ErrorState
        title="Couldn't load the history"
        error={history.error}
        onRetry={() => void history.refetch()}
      />
    );
  }
  if (history.data.activity.length === 0) {
    return (
      <div className="flex items-center gap-2 py-2 text-muted-foreground">
        <History className="size-4" aria-hidden />
        <p>No history yet.</p>
      </div>
    );
  }

  const userNames = new Map((members.data?.members ?? []).map((m) => [m.id, m.name]));
  const labelNames = new Map((labels.data ?? []).map((l) => [l.id, l.name]));
  const names: Names = {
    user: (id) => (typeof id === "string" ? (userNames.get(id) ?? "a former member") : "nobody"),
    label: (id) => (typeof id === "string" ? (labelNames.get(id) ?? "a deleted label") : "?"),
    ticket: (id) =>
      typeof id === "string" ? (history.data.ticketKeys[id] ?? "a deleted ticket") : "none",
    status: statusNames,
  };

  return (
    <ol className="flex flex-col gap-3" aria-label="History">
      {history.data.activity.map((a) => (
        <li key={a.id} className="flex items-start gap-2 text-muted-foreground">
          <UserAvatar user={a.actor} className="mt-px size-5 text-[9px]" />
          <p className="min-w-0 flex-1">
            {apiCreationName(a) ? (
              <>
                Created via API by <B>{apiCreationName(a)}</B>
              </>
            ) : (
              <>
                <B>{a.actor.name}</B> {describe(a, names)}
              </>
            )}{" "}
            <time
              dateTime={new Date(a.createdAt).toISOString()}
              title={formatDateTime(a.createdAt)}
              className="text-xs whitespace-nowrap"
            >
              · {formatRelative(a.createdAt)}
            </time>
          </p>
        </li>
      ))}
    </ol>
  );
}
