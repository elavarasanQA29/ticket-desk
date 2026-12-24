/** Ticket history. */
import { and, desc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import type { ActivityResponse } from "@shared/schemas";
import { activity, projects, tickets, user } from "../db/schema";
import { getTicket } from "../lib/permissions";
import type { AppEnv } from "../types";

/** A ticket's history is short; this only guards against runaway rows. */
const MAX_ROWS = 500;

const parse = (value: string | null): unknown => (value === null ? null : JSON.parse(value));

/** A "created" row keeps the API key's record id for evidence uploads; members don't see it. */
function hideApiKeyId(value: unknown): unknown {
  if (!value || typeof value !== "object" || !("apiKeyId" in value)) return value;
  const shown: Record<string, unknown> = { ...value };
  delete shown.apiKeyId;
  return shown;
}

/**
 * GET /api/tickets/:id/activity — newest first, with the actor. Values are ids; the client resolves
 * names from the members and labels lists. Parent tickets are resolved here (`ticketKeys`) because
 * the client has no list of every ticket.
 */
export const ticketActivityRoutes = new Hono<AppEnv>().get("/", async (c) => {
  const { db, orgId } = c.var;
  const ticket = await getTicket(db, orgId, c.req.param("id") ?? "");
  const rows = await db
    .select({ row: activity, actor: user })
    .from(activity)
    .innerJoin(user, eq(user.id, activity.actorId))
    .where(and(eq(activity.organizationId, orgId), eq(activity.ticketId, ticket.id)))
    .orderBy(desc(activity.createdAt), desc(activity.id))
    .limit(MAX_ROWS);

  const items = rows.map(({ row, actor }) => ({
    id: row.id,
    action: row.action,
    field: row.field,
    oldValue: parse(row.oldValue),
    newValue: hideApiKeyId(parse(row.newValue)),
    actor: { id: actor.id, name: actor.name, email: actor.email, image: actor.image },
    createdAt: row.createdAt,
  }));

  const parentIds = [
    ...new Set(
      items
        .filter((i) => i.field === "parent")
        .flatMap((i) => [i.oldValue, i.newValue])
        .filter((v): v is string => typeof v === "string"),
    ),
  ].slice(0, 90);
  const ticketKeys: Record<string, string> = {};
  if (parentIds.length > 0) {
    // Deleted parents included: history still names them.
    const parents = await db
      .select({ id: tickets.id, number: tickets.number, projectKey: projects.key })
      .from(tickets)
      .innerJoin(projects, eq(projects.id, tickets.projectId))
      .where(and(eq(tickets.organizationId, orgId), inArray(tickets.id, parentIds)));
    for (const p of parents) ticketKeys[p.id] = `${p.projectKey}-${p.number}`;
  }

  const body: ActivityResponse = { activity: items, ticketKeys };
  return c.json(body);
});
