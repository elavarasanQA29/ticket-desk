import { expect, test } from "@playwright/test";
import type { TicketCard } from "@shared/schemas";
import { listSortFromParams, sortTickets } from "../../src/client/features/board/list-sort";

const card = (
  key: string,
  over: Partial<Pick<TicketCard, "priority" | "dueDate" | "updatedAt">>,
): TicketCard => ({
  id: key,
  key,
  number: 1,
  projectId: "p",
  type: "task",
  title: key,
  status: "todo",
  priority: "medium",
  assignee: null,
  labels: [],
  dueDate: null,
  rank: "a0",
  commentCount: 0,
  attachmentCount: 0,
  subtasks: { done: 0, total: 0 },
  parentKey: null,
  updatedAt: 0,
  completedAt: null,
  ...over,
});

const order = (cards: TicketCard[]) => cards.map((c) => c.key);

test("board order keeps the input", () => {
  const cards = [card("A", { priority: "low" }), card("B", { priority: "urgent" })];
  expect(order(sortTickets(cards, "board"))).toEqual(["A", "B"]);
});

test("priority: urgent first, ties keep board order", () => {
  const cards = [
    card("A", { priority: "low" }),
    card("B", { priority: "high" }),
    card("C", { priority: "urgent" }),
    card("D", { priority: "high" }),
  ];
  expect(order(sortTickets(cards, "priority"))).toEqual(["C", "B", "D", "A"]);
});

test("due date: soonest first, no date last", () => {
  const cards = [
    card("A", {}),
    card("B", { dueDate: "2026-12-01" }),
    card("C", { dueDate: "2026-11-30" }),
    card("D", {}),
  ];
  expect(order(sortTickets(cards, "due"))).toEqual(["C", "B", "A", "D"]);
});

test("last updated: newest first", () => {
  const cards = [
    card("A", { updatedAt: 1 }),
    card("B", { updatedAt: 3 }),
    card("C", { updatedAt: 2 }),
  ];
  expect(order(sortTickets(cards, "updated"))).toEqual(["B", "C", "A"]);
});

test("unknown sort in the URL falls back to board order", () => {
  expect(listSortFromParams(new URLSearchParams("sort=priority"))).toBe("priority");
  expect(listSortFromParams(new URLSearchParams("sort=nope"))).toBe("board");
  expect(listSortFromParams(new URLSearchParams())).toBe("board");
});
