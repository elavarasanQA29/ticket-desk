import { and, count, eq, exists, gte, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import {
  boardQuerySchema,
  DONE_RECENT_DAYS,
  TICKET_STATUSES,
  type BoardResponse,
  type TicketCard,
  type TicketStatus,
} from "@shared/schemas";
import { ticketLabels, tickets } from "../db/schema";
import { validationError } from "../lib/errors";
import { getProject } from "../lib/permissions";
import { archivedDone, DAY_MS, loadCards, ticketSearch } from "../lib/tickets";
import type { AppEnv } from "../types";
import { projectIdParam } from "./params";

/** Mounted at /api/projects/:projectId/board (session checked by the parent router). */
export const boardRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const query = boardQuerySchema.safeParse(c.req.query());
  if (!query.success) throw validationError(query.error);
  const f = query.data;
  const { db, orgId, user } = c.var;
  const project = await getProject(db, orgId, projectIdParam(c));

  const filters: (SQL | undefined)[] = [
    eq(tickets.projectId, project.id),
    isNull(tickets.deletedAt),
  ];
  if (!f.subtasks) filters.push(ne(tickets.type, "subtask"));
  const assigneeIds = f.assignee.map((id) => (id === "me" ? user.id : id));
  if (f.relatedToMe) assigneeIds.push(user.id);
  if (assigneeIds.length > 0) {
    const assigned = inArray(tickets.assigneeId, assigneeIds);
    filters.push(
      f.relatedToMe
        ? or(assigned, eq(tickets.reporterId, user.id), eq(tickets.assignedById, user.id))
        : assigned,
    );
  }
  if (f.type.length > 0) filters.push(inArray(tickets.type, f.type));
  if (f.priority.length > 0) filters.push(inArray(tickets.priority, f.priority));
  if (f.label.length > 0) {
    filters.push(
      exists(
        db
          .select({ one: sql`1` })
          .from(ticketLabels)
          .where(
            and(eq(ticketLabels.ticketId, tickets.id), inArray(ticketLabels.labelId, f.label)),
          ),
      ),
    );
  }
  if (f.q) filters.push(ticketSearch(f.q, project.key));

  const cutoff = Date.now() - DONE_RECENT_DAYS * DAY_MS;
  const visible = and(...filters, or(ne(tickets.status, "done"), gte(tickets.completedAt, cutoff)));

  const [cards, hidden] = await Promise.all([
    loadCards(db, orgId, visible),
    db
      .select({ n: count() })
      .from(tickets)
      .where(and(eq(tickets.organizationId, orgId), ...filters, archivedDone(cutoff))),
  ]);

  const columns = Object.fromEntries(TICKET_STATUSES.map((s) => [s, [] as TicketCard[]])) as Record<
    TicketStatus,
    TicketCard[]
  >;
  for (const card of cards) columns[card.status].push(card);

  const body: BoardResponse = { columns, doneHiddenCount: hidden[0]?.n ?? 0 };
  return c.json(body);
});
