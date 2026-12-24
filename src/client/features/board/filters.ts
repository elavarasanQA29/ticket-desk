import {
  TICKET_PRIORITIES,
  TICKET_TYPES,
  type TicketPriority,
  type TicketType,
} from "@shared/schemas";

/**
 * Board filters. They live in the URL query string (shareable, survives refresh) and in the
 * board query key. Names match the board API params.
 */
export type BoardFilters = {
  q: string;
  /** User ids, or "me" ("Assigned to me"). */
  assignee: string[];
  relatedToMe: boolean;
  type: TicketType[];
  priority: TicketPriority[];
  label: string[];
  subtasks: boolean;
};

const LIST_KEYS = ["assignee", "type", "priority", "label"] as const;
const FLAG_KEYS = ["relatedToMe", "subtasks"] as const;
/** Every URL param the filters own. Other params are left alone. */
const FILTER_KEYS = ["q", ...LIST_KEYS, ...FLAG_KEYS] as const;

const MAX_ITEMS = 50;

function list(params: URLSearchParams, name: string): string[] {
  const raw = params.get(name);
  if (!raw) return [];
  const items = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 64);
  // Sorted + unique, so the same filters always give the same query key.
  return [...new Set(items)].sort().slice(0, MAX_ITEMS);
}

function oneOf<T extends string>(values: readonly T[], items: string[]): T[] {
  return values.filter((v) => items.includes(v));
}

/** Read the filters from the URL. Unknown values are dropped, never sent to the server. */
export function filtersFromParams(params: URLSearchParams): BoardFilters {
  return {
    q: (params.get("q") ?? "").trim().slice(0, 200),
    assignee: list(params, "assignee"),
    relatedToMe: params.get("relatedToMe") === "1",
    type: oneOf(TICKET_TYPES, list(params, "type")),
    priority: oneOf(TICKET_PRIORITIES, list(params, "priority")),
    label: list(params, "label"),
    subtasks: params.get("subtasks") === "1",
  };
}

/** The filters as query params: only the ones that are set. */
export function filtersToParams(filters: BoardFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  for (const key of LIST_KEYS) {
    if (filters[key].length > 0) params.set(key, [...filters[key]].sort().join(","));
  }
  for (const key of FLAG_KEYS) if (filters[key]) params.set(key, "1");
  return params;
}

/** `prev` with its filter params replaced by `filters` (other params are kept). */
export function withFilters(prev: URLSearchParams, filters: BoardFilters): URLSearchParams {
  const next = new URLSearchParams(prev);
  for (const key of FILTER_KEYS) next.delete(key);
  for (const [key, value] of filtersToParams(filters)) next.set(key, value);
  return next;
}

/** True when anything narrows the board. */
export function hasActiveFilters(f: BoardFilters): boolean {
  return (
    f.q !== "" ||
    f.assignee.length > 0 ||
    f.relatedToMe ||
    f.type.length > 0 ||
    f.priority.length > 0 ||
    f.label.length > 0 ||
    f.subtasks
  );
}

/** Filters with everything cleared. */
export const clearedFilters = (): BoardFilters => ({
  q: "",
  assignee: [],
  relatedToMe: false,
  type: [],
  priority: [],
  label: [],
  subtasks: false,
});

/** Add `value` to the list, or take it out if it's there. */
export function toggleIn<T extends string>(items: T[], value: T): T[] {
  return items.includes(value) ? items.filter((v) => v !== value) : [...items, value];
}
