import { and, eq, gte, isNull, ne, or } from "drizzle-orm";
import { Hono } from "hono";
import { MY_WORK_DONE_DAYS, type MyWorkResponse } from "@shared/schemas";
import { tickets } from "../db/schema";
import { requireSession } from "../lib/session";
import { DAY_MS, loadCards } from "../lib/tickets";
import type { AppEnv } from "../types";

/** Tickets assigned to me across projects: not done, plus done in the last 7 days. */
export const myWorkRoutes = new Hono<AppEnv>().use(requireSession).get("/", async (c) => {
  const cutoff = Date.now() - MY_WORK_DONE_DAYS * DAY_MS;
  const cards = await loadCards(
    c.var.db,
    c.var.orgId,
    and(
      eq(tickets.assigneeId, c.var.user.id),
      isNull(tickets.deletedAt),
      or(ne(tickets.status, "done"), gte(tickets.completedAt, cutoff)),
    ),
  );
  const body: MyWorkResponse = { tickets: cards };
  return c.json(body);
});
