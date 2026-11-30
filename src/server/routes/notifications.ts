/** In-app notifications. */
import { and, count, desc, eq, isNull, lt, or } from "drizzle-orm";
import { Hono } from "hono";
import { notificationsQuerySchema, type NotificationsResponse } from "@shared/schemas";
import { notifications, projects, tickets, user } from "../db/schema";
import { notFound, validationError } from "../lib/errors";
import { requireSession } from "../lib/session";
import type { AppEnv } from "../types";

/** Cursor = `createdAt_id` of the last row of the previous page. */
function parseCursor(cursor: string | undefined) {
  if (!cursor) return null;
  const [at, id] = cursor.split("_");
  const createdAt = Number(at);
  if (!id || !Number.isSafeInteger(createdAt)) return null;
  return { createdAt, id };
}

export const notificationsRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/", async (c) => {
    const query = notificationsQuerySchema.safeParse(c.req.query());
    if (!query.success) throw validationError(query.error);
    const { db, orgId, user: me } = c.var;
    const cursor = parseCursor(query.data.cursor);

    // Mine, in this organization, on tickets that still exist.
    const mine = and(
      eq(notifications.organizationId, orgId),
      eq(notifications.userId, me.id),
      eq(tickets.organizationId, orgId),
      isNull(tickets.deletedAt),
    );
    const [rows, [unread]] = await Promise.all([
      db
        .select({
          n: notifications,
          actor: user,
          ticketKey: projects.key,
          ticketNumber: tickets.number,
          ticketTitle: tickets.title,
        })
        .from(notifications)
        .innerJoin(tickets, eq(tickets.id, notifications.ticketId))
        .innerJoin(projects, eq(projects.id, tickets.projectId))
        .innerJoin(user, eq(user.id, notifications.actorId))
        .where(
          and(
            mine,
            cursor
              ? or(
                  lt(notifications.createdAt, cursor.createdAt),
                  and(
                    eq(notifications.createdAt, cursor.createdAt),
                    lt(notifications.id, cursor.id),
                  ),
                )
              : undefined,
          ),
        )
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(query.data.limit + 1),
      db
        .select({ n: count() })
        .from(notifications)
        .innerJoin(tickets, eq(tickets.id, notifications.ticketId))
        .where(and(mine, isNull(notifications.readAt))),
    ]);

    const page = rows.slice(0, query.data.limit);
    const last = page[page.length - 1];
    const body: NotificationsResponse = {
      notifications: page.map(({ n, actor, ticketKey, ticketNumber, ticketTitle }) => ({
        id: n.id,
        type: n.type,
        actor: { id: actor.id, name: actor.name, email: actor.email, image: actor.image },
        ticket: { id: n.ticketId, key: `${ticketKey}-${ticketNumber}`, title: ticketTitle },
        data: n.data === null ? null : (JSON.parse(n.data) as Record<string, unknown>),
        readAt: n.readAt,
        createdAt: n.createdAt,
      })),
      unreadCount: unread?.n ?? 0,
      nextCursor:
        rows.length > query.data.limit && last ? `${last.n.createdAt}_${last.n.id}` : null,
    };
    return c.json(body);
  })
  .post("/read-all", async (c) => {
    const { db, orgId, user: me } = c.var;
    await db
      .update(notifications)
      .set({ readAt: Date.now() })
      .where(
        and(
          eq(notifications.organizationId, orgId),
          eq(notifications.userId, me.id),
          isNull(notifications.readAt),
        ),
      );
    return c.json({ ok: true as const });
  })
  .post("/:id/read", async (c) => {
    const { db, orgId, user: me } = c.var;
    const mine = and(
      eq(notifications.id, c.req.param("id")),
      eq(notifications.organizationId, orgId),
      eq(notifications.userId, me.id),
    );
    const row = await db.query.notifications.findFirst({ where: mine, columns: { readAt: true } });
    if (!row) throw notFound("Notification not found.");
    if (row.readAt === null) {
      await db.update(notifications).set({ readAt: Date.now() }).where(mine);
    }
    return c.json({ ok: true as const });
  });
