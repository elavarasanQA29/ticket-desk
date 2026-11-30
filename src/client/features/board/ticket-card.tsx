import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Calendar,
  CircleCheck,
  GripVertical,
  ListChecks,
  MessageSquare,
  Paperclip,
} from "lucide-react";
import { memo } from "react";
import type { TicketCard as TicketCardData } from "@shared/schemas";
import { UserAvatar } from "@/components/user-avatar";
import { cn } from "@/lib/utils";
import { isJustDone } from "./just-done";
import { isPendingCard } from "./queries";
import { TicketCardMenu } from "./ticket-card-menu";
import { dueState, formatDueDate, LABEL_CLASSES, PRIORITY_META, TYPE_META } from "./ticket-meta";

const MAX_LABELS = 2;

const DUE_CLASSES = {
  overdue: "bg-due-overdue-bg text-due-overdue",
  soon: "bg-due-soon-bg text-due-soon",
  normal: "text-muted-foreground",
} as const;

/** Card content. Pure, so 200 cards re-render cheaply while dragging. */
export const TicketCard = memo(function TicketCard({
  ticket,
  overlay = false,
  touchGrip = false,
}: {
  ticket: TicketCardData;
  /** Rendered in the DragOverlay: tilted, with the strong drag shadow. */
  overlay?: boolean;
  touchGrip?: boolean;
}) {
  const type = TYPE_META[ticket.type];
  const priority = PRIORITY_META[ticket.priority];
  const pending = isPendingCard(ticket.id);
  const extraLabels = ticket.labels.length - MAX_LABELS;
  const due = ticket.dueDate ? dueState(ticket.dueDate, ticket.status === "done") : null;

  return (
    <div
      className={cn(
        "flex flex-col gap-1.5 rounded-card border bg-surface p-2.5 text-left",
        overlay ? "rotate-2 cursor-grabbing shadow-drag" : "transition-shadow hover:shadow-hover",
        pending && "opacity-60",
      )}
    >
      <div
        className={cn(
          "flex items-center gap-1.5 text-xs text-muted-foreground",
          touchGrip && "pointer-coarse:pr-8",
        )}
      >
        <type.icon className={cn("size-3.5 shrink-0", type.color)} aria-label={type.label} />
        <span className="font-mono">{pending ? "Saving…" : ticket.key}</span>
        {!overlay && ticket.status === "done" && isJustDone(ticket.id) ? (
          <CircleCheck className="size-3.5 animate-done-pop text-status-done" aria-hidden />
        ) : null}
        <span className="ml-auto inline-flex items-center" title={`${priority.label} priority`}>
          <priority.icon className={cn("size-4", priority.color)} aria-hidden />
          <span className="sr-only">{priority.label} priority</span>
        </span>
      </div>

      <p className="line-clamp-2 leading-snug font-medium break-words" title={ticket.title}>
        {ticket.title}
      </p>

      {ticket.labels.length > 0 ||
      ticket.dueDate ||
      ticket.assignee ||
      ticket.attachmentCount > 0 ||
      ticket.commentCount > 0 ||
      ticket.subtasks.total > 0 ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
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
              className="text-[11px]"
              title={ticket.labels
                .slice(MAX_LABELS)
                .map((l) => l.name)
                .join(", ")}
            >
              +{extraLabels}
            </span>
          ) : null}

          {ticket.dueDate && due ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-sm px-1 py-px",
                DUE_CLASSES[due],
              )}
            >
              <Calendar className="size-3" aria-hidden />
              <span className="sr-only">{due === "overdue" ? "Overdue, due" : "Due"}</span>
              {formatDueDate(ticket.dueDate)}
            </span>
          ) : null}

          {ticket.attachmentCount > 0 ? (
            <span className="inline-flex items-center gap-0.5">
              <Paperclip className="size-3" aria-hidden />
              <span className="sr-only">Attachments:</span>
              {ticket.attachmentCount}
            </span>
          ) : null}
          {ticket.commentCount > 0 ? (
            <span className="inline-flex items-center gap-0.5">
              <MessageSquare className="size-3" aria-hidden />
              <span className="sr-only">Comments:</span>
              {ticket.commentCount}
            </span>
          ) : null}
          {ticket.subtasks.total > 0 ? (
            <span className="inline-flex items-center gap-0.5">
              <ListChecks className="size-3" aria-hidden />
              <span className="sr-only">Subtasks done:</span>
              {ticket.subtasks.done}/{ticket.subtasks.total}
            </span>
          ) : null}

          {ticket.assignee ? (
            <span className="ml-auto" title={`Assigned to ${ticket.assignee.name}`}>
              <UserAvatar user={ticket.assignee} className="size-5 text-[9px]" />
              <span className="sr-only">Assigned to {ticket.assignee.name}</span>
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

/** A card in a column. Mouse and keyboard drag from the card, touch drags from the grip. */
export function SortableTicketCard({
  ticket,
  onOpen,
}: {
  ticket: TicketCardData;
  /** Click or Enter opens the ticket panel. */
  onOpen: (ticket: TicketCardData) => void;
}) {
  const pending = isPendingCard(ticket.id);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
    active,
  } = useSortable({
    id: ticket.id,
    disabled: pending,
  });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "relative rounded-card",
        isDragging && "outline-2 outline-primary/60 outline-dashed",
      )}
    >
      <TicketCardMenu ticket={ticket} disabled={pending || !!active}>
        <div
          ref={setActivatorNodeRef}
          className={cn(
            "touch-manipulation rounded-card outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !pending && "cursor-grab select-none",
          )}
          aria-label={pending ? `${ticket.title} (saving)` : `${ticket.key}: ${ticket.title}`}
          data-ticket-key={pending ? undefined : ticket.key}
          {...attributes}
          onMouseDown={(event) => {
            listeners?.onMouseDown?.(event);
          }}
          onClick={(event) => {
            if (!pending && event.currentTarget.dataset.state !== "open") onOpen(ticket);
          }}
          onKeyDown={(e) => {
            listeners?.onKeyDown?.(e);
            // During a keyboard drag Enter drops the card; it doesn't open it.
            if (!e.defaultPrevented && e.key === "Enter" && !pending && !active) {
              e.preventDefault();
              onOpen(ticket);
            }
          }}
        >
          <div className={cn(isDragging && "invisible")}>
            <TicketCard ticket={ticket} touchGrip={!pending} />
          </div>
        </div>
      </TicketCardMenu>
      {pending ? null : (
        <span
          title="Drag ticket"
          aria-hidden
          className={cn(
            "absolute top-1 right-1 hidden size-8 touch-none items-center justify-center rounded-sm text-muted-foreground select-none pointer-coarse:flex",
            isDragging && "invisible",
          )}
          onMouseDown={(event) => {
            listeners?.onMouseDown?.(event);
          }}
          onTouchStart={(event) => {
            listeners?.onTouchStart?.(event);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
          }}
        >
          <GripVertical className="size-4" />
        </span>
      )}
    </li>
  );
}
