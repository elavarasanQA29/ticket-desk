import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MeasuringStrategy,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DroppableContainer,
  type KeyboardCoordinateGetter,
  type UniqueIdentifier,
} from "@dnd-kit/core";
import { arrayMove, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { useCallback, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  TICKET_STATUSES,
  type BoardResponse,
  type Project,
  type TicketCard as TicketCardData,
  type TicketStatus,
} from "@shared/schemas";
import { useMe } from "@/features/auth/me";
import { markOpenedFromBoard, useSearch, withSearch } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { ArchiveLink } from "./archive-link";
import { BoardColumn } from "./board-column";
import { isPendingCard, useMoveTicket, useQuickAddTicket, type BoardFilters } from "./queries";
import { TicketCard } from "./ticket-card";
import { columnDropId, STATUS_META, statusFromDropId } from "./ticket-meta";

type ColumnIds = Record<TicketStatus, string[]>;

const idsOf = (board: BoardResponse): ColumnIds => ({
  todo: board.columns.todo.map((t) => t.id),
  in_progress: board.columns.in_progress.map((t) => t.id),
  in_review: board.columns.in_review.map((t) => t.id),
  done: board.columns.done.map((t) => t.id),
});

function findColumn(ids: ColumnIds, id: UniqueIdentifier): TicketStatus | null {
  const fromDrop = statusFromDropId(id);
  if (fromDrop) return fromDrop;
  return TICKET_STATUSES.find((s) => ids[s].includes(String(id))) ?? null;
}

/** Column of a droppable: cards carry their SortableContext id (= status); columns use `column:x`. */
function droppableStatus(entry: DroppableContainer | undefined): TicketStatus | null {
  if (!entry) return null;
  const sortable: unknown = entry.data.current?.sortable;
  if (sortable && typeof sortable === "object" && "containerId" in sortable) {
    return statusFromDropId(`column:${String(sortable.containerId)}`);
  }
  return statusFromDropId(entry.id);
}

/**
 * Keyboard moves. Up/Down use dnd-kit's sortable helper. Left/Right jump to the next column, next
 * to the card at about the same height (the stock helper often picks a card in the same column).
 */
const boardKeyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const dir = event.code === "ArrowRight" ? 1 : event.code === "ArrowLeft" ? -1 : 0;
  if (dir === 0) return sortableKeyboardCoordinates(event, args);
  event.preventDefault();

  const { active, over, collisionRect, droppableContainers, droppableRects } = args.context;
  if (!active || !collisionRect) return undefined;
  const from = droppableStatus(droppableContainers.get(over?.id ?? active.id));
  const to = from ? TICKET_STATUSES[TICKET_STATUSES.indexOf(from) + dir] : undefined;
  if (!to) return undefined;

  let best: HTMLElement | null = null;
  let bestDistance = Infinity;
  for (const entry of droppableContainers.getEnabled()) {
    if (entry.id === active.id || droppableStatus(entry) !== to) continue;
    const rect = droppableRects.get(entry.id);
    if (!rect || !entry.node.current) continue;
    // The empty column's own droppable only wins when the column has no cards.
    const distance =
      entry.id === columnDropId(to)
        ? Number.MAX_SAFE_INTEGER
        : Math.abs(rect.top - collisionRect.top);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = entry.node.current;
    }
  }
  if (!best) return undefined;
  // Bring the target on screen first; otherwise the sensor scrolls the board instead of moving
  // the card, and the drop target only catches up on the next key press.
  best.scrollIntoView({ block: "nearest", inline: "nearest" });
  const rect = best.getBoundingClientRect();
  return { x: rect.left, y: rect.top };
};

/** Rank of the nearest confirmed card in `dir` direction (pending cards have no rank yet). */
function neighbourRank(
  list: string[],
  from: number,
  dir: -1 | 1,
  cards: Map<string, TicketCardData>,
): string | null {
  for (let i = from + dir; i >= 0 && i < list.length; i += dir) {
    const id = list[i];
    if (id && !isPendingCard(id)) return cards.get(id)?.rank ?? null;
  }
  return null;
}

export function Board({
  project,
  board,
  filters,
  onDragActivityChange,
}: {
  project: Project;
  board: BoardResponse;
  filters: BoardFilters;
  onDragActivityChange: (active: boolean) => void;
}) {
  const move = useMoveTicket(project.id, filters);
  const quickAdd = useQuickAddTicket(project.id, filters);
  const { statusNames } = useMe();

  const cards = useMemo(() => {
    const map = new Map<string, TicketCardData>();
    for (const s of TICKET_STATUSES) for (const t of board.columns[s]) map.set(t.id, t);
    return map;
  }, [board]);
  const serverIds = useMemo(() => idsOf(board), [board]);

  // While dragging, the columns are a local list of ids so cards can hop between columns.
  const [dragIds, setDragIds] = useState<ColumnIds | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dropPreview, setDropPreview] = useState<{ board: BoardResponse; ids: ColumnIds } | null>(
    null,
  );
  if (dropPreview && dropPreview.board !== board) setDropPreview(null);
  const ids = dragIds ?? dropPreview?.ids ?? serverIds;

  const sensors = useSensors(
    // Click without moving 5px is a click (opens the ticket), not a drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // The touch grip drags; holding the card itself opens its actions menu.
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 5 } }),
    // Space picks a card up; Enter is left free to open the ticket.
    useSensor(KeyboardSensor, {
      coordinateGetter: boardKeyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  const router = useRouter();
  const search = useSearch();
  const lastDragEnd = useRef(0);
  const openTicket = useCallback(
    (ticket: TicketCardData) => {
      // A drop can end with a click on the card it started from: that's not an "open".
      if (Date.now() - lastDragEnd.current < 250) return;
      const path = `/p/${project.key}/t/${ticket.key}`;
      markOpenedFromBoard(path);
      router.push(withSearch(path, search));
    },
    [router, project.key, search],
  );

  const describe = (id: UniqueIdentifier) => {
    const ticket = cards.get(String(id));
    return ticket ? `${ticket.key} ${ticket.title}` : "Ticket";
  };
  const describeTarget = (overId: UniqueIdentifier) => {
    const status = findColumn(ids, overId);
    if (!status) return "";
    const list = ids[status];
    const index = list.indexOf(String(overId));
    const where = statusNames[status];
    return index >= 0 ? `${where}, position ${index + 1} of ${list.length}` : where;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Picked up ${describe(active.id)}.`,
    onDragOver: ({ active, over }) =>
      over ? `${describe(active.id)} is over ${describeTarget(over.id)}.` : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? `${describe(active.id)} dropped in ${describeTarget(over.id)}.`
        : `${describe(active.id)} dropped.`,
    onDragCancel: ({ active }) => `Moving ${describe(active.id)} was cancelled.`,
  };

  function handleDragStart({ active }: DragStartEvent) {
    onDragActivityChange(true);
    setActiveId(String(active.id));
    setDragIds(ids);
  }

  function handleDragOver({ active, over }: DragOverEvent) {
    if (!over) return;
    setDragIds((prev) => {
      if (!prev) return prev;
      const from = findColumn(prev, active.id);
      const to = findColumn(prev, over.id);
      if (!from || !to || from === to) return prev;

      const activeKey = String(active.id);
      const target = prev[to];
      let index = target.indexOf(String(over.id));
      if (index < 0) {
        index = target.length;
      } else {
        const rect = active.rect.current.translated;
        if (rect && rect.top > over.rect.top + over.rect.height / 2) index += 1;
      }
      return {
        ...prev,
        [from]: prev[from].filter((id) => id !== activeKey),
        [to]: [...target.slice(0, index), activeKey, ...target.slice(index)],
      };
    });
  }

  function reset() {
    onDragActivityChange(false);
    lastDragEnd.current = Date.now();
    setActiveId(null);
    setDragIds(null);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    const current = dragIds;
    reset();
    const ticket = cards.get(String(active.id));
    if (!over || !current || !ticket) return;

    const to = findColumn(current, over.id);
    if (!to) return;
    let list = current[to];
    const oldIndex = list.indexOf(ticket.id);
    const overIndex = statusFromDropId(over.id) ? list.length - 1 : list.indexOf(String(over.id));
    if (oldIndex >= 0 && overIndex >= 0 && oldIndex !== overIndex) {
      list = arrayMove(list, oldIndex, overIndex);
    }
    const index = list.indexOf(ticket.id);
    if (index < 0) return;
    if (to === ticket.status && serverIds[to].indexOf(ticket.id) === index) return;

    const finalIds: ColumnIds = { ...current, [to]: list };
    // Keep the drop target in place while the move updates the query cache.
    // The overlay measures the card as soon as the drag ends.
    setDropPreview({ board, ids: finalIds });
    const statusChanged = to !== ticket.status;
    const moved: TicketCardData = statusChanged
      ? { ...ticket, status: to, completedAt: to === "done" ? Date.now() : null }
      : ticket;
    const pick = (s: TicketStatus) =>
      finalIds[s].flatMap((id) => {
        if (id === ticket.id) return [moved];
        const card = cards.get(id);
        return card ? [card] : [];
      });

    move.mutate({
      ticketId: ticket.id,
      body: {
        status: to,
        beforeRank: neighbourRank(list, index, -1, cards),
        afterRank: neighbourRank(list, index, 1, cards),
      },
      next: {
        ...board,
        columns: {
          todo: pick("todo"),
          in_progress: pick("in_progress"),
          in_review: pick("in_review"),
          done: pick("done"),
        },
      },
    });
  }

  // Phones: one column per screen with snap; the tabs above show and pick the column.
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [visibleColumn, setVisibleColumn] = useState(0);
  function onBoardScroll() {
    const el = scrollerRef.current;
    const first = el?.firstElementChild;
    if (!el || !(first instanceof HTMLElement)) return;
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    setVisibleColumn(Math.round(el.scrollLeft / (first.offsetWidth + gap)));
  }
  function showColumn(index: number) {
    const column = scrollerRef.current?.children[index];
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    column?.scrollIntoView({
      inline: "start",
      block: "nearest",
      behavior: reduce ? "auto" : "smooth",
    });
  }

  const activeTicket = activeId ? cards.get(activeId) : undefined;
  const empty = TICKET_STATUSES.every((s) => board.columns[s].length === 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {empty && board.doneHiddenCount === 0 ? (
        <p className="px-4 pt-4 text-muted-foreground">
          No tickets yet. Press <kbd className="font-mono font-semibold text-foreground">C</kbd> to
          create one.
        </p>
      ) : null}
      <nav aria-label="Columns" className="flex gap-1 px-4 pt-3 md:hidden">
        {TICKET_STATUSES.map((status, i) => (
          <button
            key={status}
            type="button"
            aria-current={visibleColumn === i ? "true" : undefined}
            className={cn(
              "flex h-8 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md px-1 text-xs text-muted-foreground",
              visibleColumn === i && "bg-accent font-medium text-foreground",
            )}
            onClick={() => {
              showColumn(i);
            }}
          >
            <span
              className={cn("size-2 shrink-0 rounded-full", STATUS_META[status].dot)}
              aria-hidden
            />
            <span className="truncate">{statusNames[status]}</span>
            <span className="tabular-nums">{ids[status].length}</span>
          </button>
        ))}
      </nav>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        // Cards change columns and columns scroll mid-drag: keep droppable rects fresh.
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        accessibility={{
          announcements,
          screenReaderInstructions: {
            draggable:
              "Press Enter to open the ticket or Shift+F10 for actions. To move it, press Space. Use the arrow keys to move it within or between columns. Press Space or Enter again to drop it, or Escape to cancel.",
          },
        }}
        onDragStart={handleDragStart}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
        onDragCancel={reset}
      >
        <div
          ref={scrollerRef}
          onScroll={onBoardScroll}
          className="relative flex min-h-0 flex-1 snap-x snap-mandatory scroll-px-4 items-start gap-3 overflow-x-auto p-4 md:snap-none"
        >
          {TICKET_STATUSES.map((status) => (
            <BoardColumn
              key={status}
              status={status}
              cards={ids[status].flatMap((id) => {
                const card = cards.get(id);
                return card ? [card] : [];
              })}
              onOpen={openTicket}
              onQuickAdd={(title) => {
                quickAdd.mutate({
                  body: { title, status },
                  tempId: `pending:${crypto.randomUUID()}`,
                });
              }}
              footer={
                status === "done" && board.doneHiddenCount > 0 ? (
                  <ArchiveLink projectKey={project.key} count={board.doneHiddenCount} />
                ) : null
              }
            />
          ))}
        </div>
        <DragOverlay>
          {activeTicket ? <TicketCard ticket={activeTicket} overlay /> : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
