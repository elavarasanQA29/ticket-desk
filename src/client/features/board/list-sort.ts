import { TICKET_PRIORITIES, type TicketCard } from "@shared/schemas";

/** List view sort. Kept in the URL as `?sort=`. */
export const LIST_SORTS = ["board", "priority", "due", "updated"] as const;
export type ListSort = (typeof LIST_SORTS)[number];

export const LIST_SORT_LABELS: Record<ListSort, string> = {
  board: "Board order",
  priority: "Priority",
  due: "Due date",
  updated: "Last updated",
};

export function listSortFromParams(params: Pick<URLSearchParams, "get">): ListSort {
  const value = params.get("sort");
  return LIST_SORTS.find((s) => s === value) ?? "board";
}

const priorityIndex = (t: TicketCard) => TICKET_PRIORITIES.indexOf(t.priority);

const COMPARE: Record<Exclude<ListSort, "board">, (a: TicketCard, b: TicketCard) => number> = {
  // Urgent first.
  priority: (a, b) => priorityIndex(a) - priorityIndex(b),
  // Soonest first, no due date last. Dates are YYYY-MM-DD, so text order is date order.
  due: (a, b) => {
    if (a.dueDate === b.dueDate) return 0;
    if (a.dueDate === null) return 1;
    if (b.dueDate === null) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  },
  // Newest first.
  updated: (a, b) => b.updatedAt - a.updatedAt,
};

/** Tickets of one status group, sorted. Input is in board order; ties keep it (stable sort). */
export function sortTickets(tickets: TicketCard[], sort: ListSort): TicketCard[] {
  return sort === "board" ? tickets : [...tickets].sort(COMPARE[sort]);
}
