import { and, desc, eq, gt, inArray, ne } from "drizzle-orm";
import type { ActivityAction, ActivityField } from "@shared/schemas";
import type { Executor } from "../db/client";
import { activity, user } from "../db/schema";

export type ActivityEntry = {
  orgId: string;
  ticketId: string;
  actorId: string;
  action: ActivityAction;
  field?: ActivityField;
  /** Ids or plain values, never names (the UI resolves names). JSON-encoded on write. */
  oldValue?: unknown;
  newValue?: unknown;
};

const encode = (value: unknown) => (value === undefined ? null : JSON.stringify(value));

/** 1000 rows × 9 columns stays well under Postgres' 65535 bound parameters per statement. */
const ROWS_PER_INSERT = 1000;

/**
 * Insert activity rows. Pass the transaction (`tx`) of the ticket change so the change and its
 * history are written together.
 */
export async function logActivity(db: Executor, entries: ActivityEntry[], now = Date.now()) {
  const rows = entries.map((e) => ({
    id: crypto.randomUUID(),
    organizationId: e.orgId,
    ticketId: e.ticketId,
    actorId: e.actorId,
    action: e.action,
    field: e.field ?? null,
    oldValue: encode(e.oldValue),
    newValue: encode(e.newValue),
    createdAt: now,
  }));
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    await db.insert(activity).values(rows.slice(i, i + ROWS_PER_INSERT));
  }
}

/**
 * The latest change to one of `fields` of a ticket made by someone other than `userId` after
 * `since` (the `baseUpdatedAt` from the ticket update). Null when there is none.
 */
export async function findEditConflict(
  db: Executor,
  q: { orgId: string; ticketId: string; userId: string; fields: ActivityField[]; since: number },
) {
  const [row] = await db
    .select({ field: activity.field, name: user.name })
    .from(activity)
    .innerJoin(user, eq(user.id, activity.actorId))
    .where(
      and(
        eq(activity.organizationId, q.orgId),
        eq(activity.ticketId, q.ticketId),
        inArray(activity.field, q.fields),
        ne(activity.actorId, q.userId),
        gt(activity.createdAt, q.since),
      ),
    )
    .orderBy(desc(activity.createdAt))
    .limit(1);
  return row ?? null;
}
