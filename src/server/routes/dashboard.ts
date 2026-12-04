import { and, count, desc, eq, gte, isNull, lt, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  ticketStatusSchema,
  type DashboardResponse,
  type DashboardTicketsResponse,
} from "@shared/schemas";
import { activity, projects, tickets, user } from "../db/schema";
import { validationError } from "../lib/errors";
import { requireSession } from "../lib/session";
import type { AppEnv } from "../types";

const timestamp = z.string().regex(/^\d+$/).transform(Number).refine(Number.isSafeInteger);
const rangeSchema = z
  .object({ start: timestamp, end: timestamp })
  .refine(({ start, end }) => start < end, "The end must be after the start.");

function visibleTickets(orgId: string) {
  return and(
    eq(tickets.organizationId, orgId),
    eq(projects.organizationId, orgId),
    isNull(tickets.deletedAt),
    isNull(projects.archivedAt),
  );
}

const TICKETS_PER_PAGE = 25;
const URGENT_LIMIT = 5;
const ticketListSchema = z.object({
  page: timestamp
    .pipe(
      z
        .number()
        .min(1)
        .max(Math.floor(Number.MAX_SAFE_INTEGER / TICKETS_PER_PAGE)),
    )
    .default(1),
  view: z.enum(["all", "urgent"]).default("all"),
});

export const dashboardRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/", async (c) => {
    const range = rangeSchema.safeParse(c.req.query());
    if (!range.success) throw validationError(range.error);
    const { start, end } = range.data;
    const { db, orgId } = c.var;
    const visible = visibleTickets(orgId);
    const [totals, events] = await Promise.all([
      db
        .select({ status: tickets.status, count: count() })
        .from(tickets)
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .where(and(visible, gte(tickets.updatedAt, start), lt(tickets.updatedAt, end)))
        .groupBy(tickets.status),
      db
        .select({
          id: activity.id,
          action: activity.action,
          field: activity.field,
          createdAt: activity.createdAt,
          statusJson: sql<
            string | null
          >`case when ${activity.field} = 'status' then ${activity.newValue} end`,
          actorName: user.name,
          projectKey: projects.key,
          number: tickets.number,
          ticketTitle: tickets.title,
          ticketType: tickets.type,
        })
        .from(activity)
        .innerJoin(tickets, eq(tickets.id, activity.ticketId))
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .innerJoin(user, eq(user.id, activity.actorId))
        .where(
          and(
            visible,
            eq(activity.organizationId, orgId),
            gte(activity.createdAt, start),
            lt(activity.createdAt, end),
          ),
        )
        .orderBy(desc(activity.createdAt), desc(activity.id))
        .limit(30),
    ]);
    const counts: DashboardResponse["counts"] = { todo: 0, in_progress: 0, in_review: 0, done: 0 };
    for (const group of totals) counts[group.status] = group.count;
    const body: DashboardResponse = {
      counts,
      activity: events.map(({ projectKey, number, statusJson, ...event }) => ({
        ...event,
        ticketKey: `${projectKey}-${number}`,
        newStatus: statusJson ? ticketStatusSchema.parse(JSON.parse(statusJson)) : null,
      })),
    };
    return c.json(body);
  })
  .get("/tickets", async (c) => {
    const query = ticketListSchema.safeParse(c.req.query());
    if (!query.success) throw validationError(query.error);
    const { page, view } = query.data;
    const { db, orgId } = c.var;
    const urgent = view === "urgent";
    const rows = await db
      .select({
        id: tickets.id,
        projectKey: projects.key,
        number: tickets.number,
        title: tickets.title,
        type: tickets.type,
        status: tickets.status,
        priority: tickets.priority,
        dueDate: tickets.dueDate,
        assigneeName: user.name,
      })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .leftJoin(user, eq(user.id, tickets.assigneeId))
      .where(
        and(
          visibleTickets(orgId),
          urgent ? and(eq(tickets.priority, "urgent"), ne(tickets.status, "done")) : undefined,
        ),
      )
      .orderBy(desc(tickets.updatedAt), desc(tickets.id))
      .limit(urgent ? URGENT_LIMIT : TICKETS_PER_PAGE + 1)
      .offset(urgent ? 0 : (page - 1) * TICKETS_PER_PAGE);

    const body: DashboardTicketsResponse = {
      tickets: rows.slice(0, TICKETS_PER_PAGE).map(({ projectKey, number, ...ticket }) => ({
        ...ticket,
        key: `${projectKey}-${number}`,
      })),
      hasMore: rows.length > TICKETS_PER_PAGE,
    };
    return c.json(body);
  });
