import { and, count, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  ARCHIVE_PAGE_SIZE,
  archiveQuerySchema,
  DONE_RECENT_DAYS,
  type ArchiveResponse,
} from "@shared/schemas";
import { tickets } from "../db/schema";
import { validationError } from "../lib/errors";
import { getProject } from "../lib/permissions";
import { archivedDone, DAY_MS, loadCards, ticketSearch } from "../lib/tickets";
import type { AppEnv } from "../types";
import { projectIdParam } from "./params";

/**
 * Mounted at /api/projects/:projectId/archive (session checked by the parent router).
 * Done tickets that left the board (finished more than 14 days ago), newest finished first.
 * Subtasks are left out, like on the board: they show inside their parent ticket.
 */
export const archiveRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const query = archiveQuerySchema.safeParse(c.req.query());
  if (!query.success) throw validationError(query.error);
  const { q, offset } = query.data;
  const { db, orgId } = c.var;
  const project = await getProject(db, orgId, projectIdParam(c));

  const where = and(
    eq(tickets.organizationId, orgId),
    eq(tickets.projectId, project.id),
    isNull(tickets.deletedAt),
    ne(tickets.type, "subtask"),
    archivedDone(Date.now() - DONE_RECENT_DAYS * DAY_MS),
    q ? ticketSearch(q, project.key) : undefined,
  );

  const [page, totals] = await Promise.all([
    db
      .select({ id: tickets.id })
      .from(tickets)
      .where(where)
      .orderBy(sql`${tickets.completedAt} desc nulls last`, desc(tickets.number))
      .limit(ARCHIVE_PAGE_SIZE)
      .offset(offset),
    db.select({ n: count() }).from(tickets).where(where),
  ]);

  const ids = page.map((row) => row.id);
  const cards = ids.length > 0 ? await loadCards(db, orgId, inArray(tickets.id, ids)) : [];
  // loadCards sorts by rank: put them back in finished order.
  const byId = new Map(cards.map((card) => [card.id, card]));
  const total = totals[0]?.n ?? 0;
  const next = offset + ids.length;

  const body: ArchiveResponse = {
    tickets: ids.flatMap((id) => byId.get(id) ?? []),
    total,
    nextOffset: ids.length > 0 && next < total ? next : null,
  };
  return c.json(body);
});
