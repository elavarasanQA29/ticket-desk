import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import type { TicketCard, TicketStatus } from "@shared/schemas";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { QuickAdd } from "./quick-add";
import { SortableTicketCard } from "./ticket-card";
import { useMe } from "@/features/auth/me";
import { columnDropId, STATUS_META } from "./ticket-meta";

export function BoardColumn({
  status,
  cards,
  onOpen,
  onQuickAdd,
  footer,
}: {
  status: TicketStatus;
  cards: TicketCard[];
  onOpen: (ticket: TicketCard) => void;
  onQuickAdd: (title: string) => void;
  /** Extra content under the cards (Done: "View archive"). */
  footer?: ReactNode;
}) {
  const meta = STATUS_META[status];
  const name = useMe().statusNames[status];
  const [adding, setAdding] = useState(false);
  const { setNodeRef, isOver } = useDroppable({ id: columnDropId(status) });
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const headingId = `column-heading-${status}`;

  return (
    <section
      aria-labelledby={headingId}
      className="flex max-h-full w-[calc(100vw-2rem)] shrink-0 snap-start flex-col rounded-card bg-surface-2 md:w-[300px]"
    >
      <header className="flex h-10 shrink-0 items-center gap-2 pr-1.5 pl-3">
        <span className={cn("size-2 rounded-full", meta.dot)} aria-hidden />
        <h2 id={headingId} className="text-xs font-semibold tracking-wide uppercase">
          {name}
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">
          <span className="sr-only">,</span>
          {cards.length}
          <span className="sr-only"> tickets</span>
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          className="ml-auto text-muted-foreground"
          ref={triggerRef}
          aria-expanded={adding}
          aria-label={`Add ticket to ${name}`}
          onClick={() => {
            setAdding(true);
            inputRef.current?.focus();
          }}
        >
          <Plus aria-hidden />
        </Button>
      </header>
      {adding && (
        <div className="shrink-0 px-2 pb-2">
          <QuickAdd
            inputRef={inputRef}
            status={status}
            onCreate={onQuickAdd}
            onClose={() => {
              setAdding(false);
              triggerRef.current?.focus();
            }}
          />
        </div>
      )}

      {/* `relative`: sr-only (absolute) text inside cards must be clipped by this scroller. */}
      <div className="relative flex min-h-0 flex-col gap-2 overflow-y-auto px-2 pb-2">
        <SortableContext
          id={status}
          items={cards.map((c) => c.id)}
          strategy={verticalListSortingStrategy}
        >
          <ul
            ref={setNodeRef}
            className={cn(
              "flex min-h-10 shrink-0 flex-col gap-2 rounded-card transition-colors",
              isOver && cards.length === 0 && "bg-accent outline-2 outline-border outline-dashed",
            )}
          >
            {cards.map((ticket) => (
              <SortableTicketCard key={ticket.id} ticket={ticket} onOpen={onOpen} />
            ))}
          </ul>
        </SortableContext>

        {footer}

        {!adding && (
          <Button
            variant="ghost"
            size="sm"
            className="justify-start text-muted-foreground"
            onClick={() => {
              setAdding(true);
            }}
          >
            <Plus aria-hidden />
            Add
          </Button>
        )}
      </div>
    </section>
  );
}
