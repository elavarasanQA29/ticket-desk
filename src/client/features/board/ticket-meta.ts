import {
  Bookmark,
  Bug,
  ChevronDown,
  ChevronsUp,
  ChevronUp,
  Equal,
  GitBranch,
  SquareCheckBig,
  type LucideIcon,
} from "lucide-react";
import type { LabelColor } from "@shared/labels";
import {
  TICKET_STATUSES,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from "@shared/schemas";

// Full class names so Tailwind can see them.

/** Status colours. Status names are per organization: read them with `useMe().statusNames`. */
export const STATUS_META: Record<TicketStatus, { dot: string }> = {
  todo: { dot: "bg-status-todo" },
  in_progress: { dot: "bg-status-in-progress" },
  in_review: { dot: "bg-status-in-review" },
  done: { dot: "bg-status-done" },
};

export const TYPE_META: Record<TicketType, { label: string; icon: LucideIcon; color: string }> = {
  task: { label: "Task", icon: SquareCheckBig, color: "text-type-task" },
  bug: { label: "Bug", icon: Bug, color: "text-type-bug" },
  story: { label: "Story", icon: Bookmark, color: "text-type-story" },
  subtask: { label: "Subtask", icon: GitBranch, color: "text-type-subtask" },
};

export const PRIORITY_META: Record<
  TicketPriority,
  { label: string; icon: LucideIcon; color: string }
> = {
  urgent: { label: "Urgent", icon: ChevronsUp, color: "text-priority-urgent" },
  high: { label: "High", icon: ChevronUp, color: "text-priority-high" },
  medium: { label: "Medium", icon: Equal, color: "text-priority-medium" },
  low: { label: "Low", icon: ChevronDown, color: "text-priority-low" },
};

/** dnd-kit droppable id of a column (used when a card is dropped on an empty column). */
export const columnDropId = (status: TicketStatus) => `column:${status}`;

export function statusFromDropId(id: string | number): TicketStatus | null {
  const s = String(id);
  if (!s.startsWith("column:")) return null;
  const status = s.slice("column:".length);
  return TICKET_STATUSES.find((t) => t === status) ?? null;
}

export const LABEL_CLASSES: Record<LabelColor, string> = {
  gray: "bg-label-gray-bg text-label-gray-fg",
  red: "bg-label-red-bg text-label-red-fg",
  orange: "bg-label-orange-bg text-label-orange-fg",
  amber: "bg-label-amber-bg text-label-amber-fg",
  green: "bg-label-green-bg text-label-green-fg",
  teal: "bg-label-teal-bg text-label-teal-fg",
  blue: "bg-label-blue-bg text-label-blue-fg",
  indigo: "bg-label-indigo-bg text-label-indigo-fg",
  purple: "bg-label-purple-bg text-label-purple-fg",
  pink: "bg-label-pink-bg text-label-pink-fg",
};

/** Local calendar date as `YYYY-MM-DD`, `days` from today. */
export function isoDate(days = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY_MS = 86_400_000;

/** How a due date reads on a card: overdue (red), due within 2 days (amber) or neutral. */
export function dueState(dueDate: string, done: boolean): "overdue" | "soon" | "normal" {
  if (done) return "normal";
  const today = Date.parse(isoDate());
  const due = Date.parse(dueDate);
  if (due < today) return "overdue";
  if (due - today <= 2 * DAY_MS) return "soon";
  return "normal";
}

export function formatDueDate(dueDate: string): string {
  const [y, m, d] = dueDate.split("-").map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}
