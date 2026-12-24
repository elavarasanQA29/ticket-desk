import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { searchQuerySchema, type SearchResult } from "@shared/schemas";
import { projects, tickets } from "../db/schema";
import { validationError } from "../lib/errors";
import { parseTicketKey, parseTicketNumber } from "../lib/permissions";
import { requireSession } from "../lib/session";
import { likeTerm } from "../lib/tickets";
import type { AppEnv } from "../types";

const LIMIT = 10;

/** Command palette search: exact key/number match first, then title/description ILIKE. Top 10. */
export const searchRoutes = new Hono<AppEnv>().use(requireSession).get("/", async (c) => {
  const query = searchQuerySchema.safeParse(c.req.query());
  if (!query.success) throw validationError(query.error);
  const { q } = query.data;
  const { db, orgId } = c.var;
  const key = parseTicketKey(q);
  const number = parseTicketNumber(q);
  const term = likeTerm(q);
  // `WEB-70` matches one ticket; a bare `70` or `#70` matches ticket 70 in every project.
  const keyMatch = key
    ? and(eq(projects.key, key.projectKey), eq(tickets.number, key.number))
    : number !== null
      ? eq(tickets.number, number)
      : undefined;

  const rows = await db
    .select({
      id: tickets.id,
      number: tickets.number,
      title: tickets.title,
      status: tickets.status,
      projectKey: projects.key,
    })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(
      and(
        eq(tickets.organizationId, orgId),
        eq(projects.organizationId, orgId),
        isNull(tickets.deletedAt),
        or(
          keyMatch,
          sql`${tickets.title} ILIKE ${term} ESCAPE '\\'`,
          sql`${tickets.descriptionText} ILIKE ${term} ESCAPE '\\'`,
        ),
      ),
    )
    .orderBy(...(keyMatch ? [desc(sql`${keyMatch}`)] : []), desc(tickets.updatedAt))
    .limit(LIMIT);

  const body: SearchResult[] = rows.map((r) => ({
    id: r.id,
    key: `${r.projectKey}-${r.number}`,
    title: r.title,
    status: r.status,
    projectKey: r.projectKey,
  }));
  return c.json(body);
});
