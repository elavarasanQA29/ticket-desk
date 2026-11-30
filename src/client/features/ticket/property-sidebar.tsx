import { useQuery } from "@tanstack/react-query";
import { Calendar, Link2, UserRound } from "lucide-react";
import { useState } from "react";
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketCard,
  type TicketDetail,
  type TicketStatus,
  type TicketType,
  type UserLite,
} from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isAdmin, useMe } from "@/features/auth/me";
import { labelsQuery, membersQuery } from "@/features/board/queries";
import {
  dueState,
  formatDueDate,
  isoDate,
  LABEL_CLASSES,
  PRIORITY_META,
  STATUS_META,
  TYPE_META,
} from "@/features/board/ticket-meta";
import { cn } from "@/lib/utils";
import {
  PropertyButton,
  PropertyPicker,
  PropertyRow,
  type PickerGroup,
  type PickerOption,
} from "./property-picker";
import type { useUpdateTicket } from "./queries";
import { copyTicketLink, formatDateTime, formatRelative } from "./ticket-utils";

type Update = ReturnType<typeof useUpdateTicket>;

const PICKABLE_TYPES = ["task", "bug", "story"] as const satisfies readonly TicketType[];
const DUE_CHIPS = [
  { label: "Today", days: 0 },
  { label: "Tomorrow", days: 1 },
  { label: "Next week", days: 7 },
] as const;
const DUE_CLASSES = {
  overdue: "bg-due-overdue-bg text-due-overdue",
  soon: "bg-due-soon-bg text-due-soon",
  normal: "",
} as const;
const MAX_RECENT = 5;

const lite = (u: UserLite): UserLite => ({
  id: u.id,
  name: u.name,
  email: u.email,
  image: u.image,
});

function personOption(u: UserLite, suffix = ""): PickerOption {
  return {
    value: u.id,
    label: u.name + suffix,
    keywords: [u.email],
    content: (
      <>
        <UserAvatar user={u} className="size-5 text-[9px]" />
        <span className="truncate">
          {u.name}
          {suffix ? <span className="text-muted-foreground">{suffix}</span> : null}
        </span>
      </>
    ),
  };
}

function Person({ user, empty }: { user: UserLite | null; empty: string }) {
  if (!user) {
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <UserRound className="size-4" aria-hidden />
        {empty}
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <UserAvatar user={user} className="size-5 text-[9px]" />
      <span className="truncate">{user.name}</span>
    </span>
  );
}

/** Right column of the ticket panel: one picker per property, each saves on change. */
export function PropertySidebar({
  ticket,
  boardCards,
  update,
  onStatus,
}: {
  ticket: TicketDetail;
  /** Cards of this project's board (recent assignees, parent choices). */
  boardCards: TicketCard[];
  update: Update;
  onStatus: (status: TicketStatus) => void;
}) {
  const { user: me, role, statusNames } = useMe();
  const members = useQuery(membersQuery);
  const labels = useQuery(labelsQuery(ticket.projectId));
  const people = (members.data?.members ?? []).map(lite);
  const byId = new Map(people.map((p) => [p.id, p]));

  // ---- Status
  const status = STATUS_META[ticket.status];
  const statusGroups: PickerGroup[] = [
    {
      options: TICKET_STATUSES.map((s, i) => ({
        value: s,
        label: statusNames[s],
        content: (
          <>
            <span className={cn("size-2 rounded-full", STATUS_META[s].dot)} aria-hidden />
            {statusNames[s]}
            <kbd className="ml-auto font-mono text-xs text-muted-foreground">{i + 1}</kbd>
          </>
        ),
      })),
    },
  ];

  // ---- Assignee: Me first, then recent assignees on this board, then everyone.
  const recentIds = [
    ...new Set(
      boardCards
        .map((c) => c.assignee?.id)
        .filter((id): id is string => !!id && id !== me.id && byId.has(id)),
    ),
  ].slice(0, MAX_RECENT);
  const assigneeGroups: PickerGroup[] = [
    {
      options: [
        {
          value: "",
          label: "Unassigned",
          content: <Person user={null} empty="Unassigned" />,
        },
        personOption(byId.get(me.id) ?? lite(me), " (me)"),
      ],
    },
    {
      heading: "Recent",
      options: recentIds.flatMap((id) => {
        const p = byId.get(id);
        return p ? [personOption(p)] : [];
      }),
    },
    {
      heading: "Everyone",
      options: people
        .filter((p) => p.id !== me.id && !recentIds.includes(p.id))
        .map((p) => personOption(p)),
    },
  ];
  function setAssignee(id: string) {
    const next = id ? (byId.get(id) ?? null) : null;
    if ((next?.id ?? null) === (ticket.assignee?.id ?? null)) return;
    update.mutate({ body: { assigneeId: next?.id ?? null }, optimistic: { assignee: next } });
  }

  // ---- Priority
  const priority = PRIORITY_META[ticket.priority];
  const priorityGroups: PickerGroup[] = [
    {
      options: TICKET_PRIORITIES.map((p) => {
        const meta = PRIORITY_META[p];
        return {
          value: p,
          label: meta.label,
          content: (
            <>
              <meta.icon className={cn("size-4", meta.color)} aria-hidden />
              {meta.label}
            </>
          ),
        };
      }),
    },
  ];

  // ---- Type (a subtask becomes a normal ticket by dropping its parent in the same save)
  const type = TYPE_META[ticket.type];
  const typeGroups: PickerGroup[] = [
    {
      options: PICKABLE_TYPES.map((t) => {
        const meta = TYPE_META[t];
        return {
          value: t,
          label: meta.label,
          content: (
            <>
              <meta.icon className={cn("size-4", meta.color)} aria-hidden />
              {meta.label}
            </>
          ),
        };
      }),
    },
  ];
  function setType(value: string) {
    const next = PICKABLE_TYPES.find((t) => t === value);
    if (!next || next === ticket.type) return;
    if (ticket.type === "subtask") {
      update.mutate({
        body: { type: next, parentId: null },
        optimistic: { type: next, parent: null, parentKey: null },
      });
    } else {
      update.mutate({ body: { type: next }, optimistic: { type: next } });
    }
  }

  // ---- Labels
  const labelList = labels.data ?? [];
  const labelIds = ticket.labels.map((l) => l.id);
  const labelGroups: PickerGroup[] = [
    {
      options: labelList.map((l) => ({
        value: l.id,
        label: l.name,
        content: (
          <span
            className={cn(
              "truncate rounded-sm px-1.5 py-px text-xs font-medium",
              LABEL_CLASSES[l.color],
            )}
          >
            {l.name}
          </span>
        ),
      })),
    },
  ];
  function toggleLabel(id: string) {
    const nextIds = labelIds.includes(id) ? labelIds.filter((x) => x !== id) : [...labelIds, id];
    const next = labelList
      .filter((l) => nextIds.includes(l.id))
      .sort((a, b) => a.name.localeCompare(b.name));
    update.mutate({ body: { labelIds: nextIds }, optimistic: { labels: next } });
  }

  // ---- Reporter (admins only)
  const reporterGroups: PickerGroup[] = [{ options: people.map((p) => personOption(p)) }];

  // ---- Parent: only tickets without subtasks can become a subtask.
  const canHaveParent = ticket.subtaskList.length === 0;
  const parentChoices = boardCards.filter((c) => c.type !== "subtask" && c.id !== ticket.id);
  const parentGroups: PickerGroup[] = [
    {
      options: [
        ...(ticket.parent
          ? [
              {
                value: "",
                label: "No parent",
                content: <span className="text-muted-foreground">No parent</span>,
              },
            ]
          : []),
        ...parentChoices.map((c) => ({
          value: c.id,
          label: `${c.key} ${c.title}`,
          content: (
            <>
              <span className="shrink-0 font-mono text-xs text-muted-foreground">{c.key}</span>
              <span className="truncate">{c.title}</span>
            </>
          ),
        })),
      ],
    },
  ];
  function setParent(id: string) {
    if (id === (ticket.parent?.id ?? "")) return;
    if (!id) {
      update.mutate({
        body: { parentId: null, type: "task" },
        optimistic: { parent: null, parentKey: null, type: "task" },
      });
      return;
    }
    const card = parentChoices.find((c) => c.id === id);
    if (!card) return;
    update.mutate({
      body: { parentId: id, type: "subtask" },
      optimistic: {
        parent: { id, key: card.key, title: card.title },
        parentKey: card.key,
        type: "subtask",
      },
    });
  }

  const due = ticket.dueDate ? dueState(ticket.dueDate, ticket.status === "done") : null;

  return (
    <div className="flex flex-col gap-0.5">
      <PropertyRow label="Status">
        <PropertyPicker
          label="Status"
          valueText={statusNames[ticket.status]}
          trigger={
            <>
              <span className={cn("size-2 rounded-full", status.dot)} aria-hidden />
              {statusNames[ticket.status]}
            </>
          }
          groups={statusGroups}
          selected={[ticket.status]}
          onSelect={(v) => {
            const next = TICKET_STATUSES.find((s) => s === v);
            if (next && next !== ticket.status) onStatus(next);
          }}
        />
      </PropertyRow>

      <PropertyRow label="Assignee">
        <PropertyPicker
          label="Assignee"
          valueText={ticket.assignee?.name ?? "Unassigned"}
          trigger={<Person user={ticket.assignee} empty="Unassigned" />}
          groups={assigneeGroups}
          selected={[ticket.assignee?.id ?? ""]}
          onSelect={setAssignee}
          searchPlaceholder="Search people…"
          footer={
            <p className="border-t px-2.5 py-1.5 text-xs text-muted-foreground">
              Press <kbd className="font-mono font-semibold">I</kbd> in the panel to assign to
              yourself.
            </p>
          }
        />
      </PropertyRow>

      <PropertyRow label="Priority">
        <PropertyPicker
          label="Priority"
          valueText={priority.label}
          trigger={
            <>
              <priority.icon className={cn("size-4", priority.color)} aria-hidden />
              {priority.label}
            </>
          }
          groups={priorityGroups}
          selected={[ticket.priority]}
          onSelect={(v) => {
            const next = TICKET_PRIORITIES.find((p) => p === v);
            if (next && next !== ticket.priority) {
              update.mutate({ body: { priority: next }, optimistic: { priority: next } });
            }
          }}
        />
      </PropertyRow>

      <PropertyRow label="Type">
        <PropertyPicker
          label="Type"
          valueText={type.label}
          trigger={
            <>
              <type.icon className={cn("size-4", type.color)} aria-hidden />
              {type.label}
            </>
          }
          groups={typeGroups}
          selected={[ticket.type]}
          onSelect={setType}
        />
      </PropertyRow>

      <PropertyRow label="Labels">
        <PropertyPicker
          label="Labels"
          valueText={ticket.labels.length ? ticket.labels.map((l) => l.name).join(", ") : "None"}
          trigger={
            ticket.labels.length === 0 ? (
              <span className="text-muted-foreground">None</span>
            ) : (
              ticket.labels.map((l) => (
                <span
                  key={l.id}
                  className={cn(
                    "max-w-32 truncate rounded-sm px-1.5 py-px text-xs font-medium",
                    LABEL_CLASSES[l.color],
                  )}
                >
                  {l.name}
                </span>
              ))
            )
          }
          groups={labelGroups}
          selected={labelIds}
          onSelect={toggleLabel}
          multiple
          searchPlaceholder="Search labels…"
          emptyText={
            labels.isPending
              ? "Loading labels…"
              : labels.isError
                ? "Couldn't load labels."
                : labelList.length === 0
                  ? "This project has no labels yet."
                  : "No matches."
          }
        />
      </PropertyRow>

      <PropertyRow label="Due date">
        <DueDatePicker
          value={ticket.dueDate}
          tone={due ? DUE_CLASSES[due] : ""}
          onChange={(dueDate) => {
            if (dueDate !== ticket.dueDate) {
              update.mutate({ body: { dueDate }, optimistic: { dueDate } });
            }
          }}
        />
      </PropertyRow>

      <PropertyRow label="Reporter">
        {isAdmin(role) ? (
          <PropertyPicker
            label="Reporter"
            valueText={ticket.reporter.name}
            trigger={<Person user={ticket.reporter} empty="" />}
            groups={reporterGroups}
            selected={[ticket.reporter.id]}
            onSelect={(id) => {
              const next = byId.get(id);
              if (next && next.id !== ticket.reporter.id) {
                update.mutate({ body: { reporterId: id }, optimistic: { reporter: next } });
              }
            }}
            searchPlaceholder="Search people…"
          />
        ) : (
          <div className="px-2 py-1">
            <Person user={ticket.reporter} empty="" />
          </div>
        )}
      </PropertyRow>

      {canHaveParent ? (
        <PropertyRow label="Parent">
          <PropertyPicker
            label="Parent"
            valueText={ticket.parent ? `${ticket.parent.key} ${ticket.parent.title}` : "None"}
            trigger={
              ticket.parent ? (
                <>
                  <span className="font-mono text-xs text-muted-foreground">
                    {ticket.parent.key}
                  </span>
                  <span className="truncate">{ticket.parent.title}</span>
                </>
              ) : (
                <span className="text-muted-foreground">None</span>
              )
            }
            groups={parentGroups}
            selected={[ticket.parent?.id ?? ""]}
            onSelect={setParent}
            searchPlaceholder="Search tickets…"
            emptyText="No tickets on this board to pick."
            footer={
              ticket.parent ? null : (
                <p className="border-t px-2.5 py-1.5 text-xs text-muted-foreground">
                  Picking a parent turns this ticket into a subtask.
                </p>
              )
            }
          />
        </PropertyRow>
      ) : null}

      <div className="mt-3 flex flex-col gap-1 border-t pt-3 text-xs text-muted-foreground">
        <p title={formatDateTime(ticket.createdAt)}>Created {formatRelative(ticket.createdAt)}</p>
        <p title={formatDateTime(ticket.updatedAt)}>Updated {formatRelative(ticket.updatedAt)}</p>
        <Button
          variant="outline"
          size="sm"
          className="mt-2 self-start"
          onClick={() => {
            void copyTicketLink(ticket.key);
          }}
        >
          <Link2 aria-hidden />
          Copy link
        </Button>
      </div>
    </div>
  );
}

/** Due date: quick chips (Today, Tomorrow, Next week, Clear) plus a date field. */
function DueDatePicker({
  value,
  tone,
  onChange,
}: {
  value: string | null;
  tone: string;
  onChange: (value: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const pick = (next: string | null) => {
    onChange(next);
    setOpen(false);
  };
  // The date field saves when the popover closes (or on Enter), not on every keystroke:
  // typing a year passes through dates like 0002-01-31.
  const commitDraft = () => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(draft) && draft !== value) onChange(draft);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(value ?? "");
        else commitDraft();
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <PropertyButton label="Due date" valueText={value ? formatDueDate(value) : "None"}>
          {value ? (
            <span className={cn("inline-flex items-center gap-1 rounded-sm px-1 py-px", tone)}>
              <Calendar className="size-3.5" aria-hidden />
              {formatDueDate(value)}
            </span>
          ) : (
            <span className="text-muted-foreground">None</span>
          )}
        </PropertyButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-64 flex-col gap-2 p-2">
        <div className="flex flex-wrap gap-1.5">
          {DUE_CHIPS.map((chip) => (
            <Button
              key={chip.label}
              variant="outline"
              size="xs"
              onClick={() => {
                pick(isoDate(chip.days));
              }}
            >
              {chip.label}
            </Button>
          ))}
          <Button
            variant="ghost"
            size="xs"
            disabled={!value}
            onClick={() => {
              pick(null);
            }}
          >
            Clear
          </Button>
        </div>
        <Input
          type="date"
          aria-label="Pick a date"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitDraft();
              setOpen(false);
            }
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
