import type { NotificationType, TicketStatus } from "@shared/schemas";
import type { Executor } from "../db/client";
import { notifications } from "../db/schema";

/** Ticket events that can notify people. */
export type NotifyEvent =
  | { type: "assigned"; assigneeId: string }
  | { type: "status_changed"; from: TicketStatus; to: TicketStatus }
  /** A new comment. `mentionedIds` must already be checked to be members of the organization. */
  | { type: "commented"; commentId: string; mentionedIds: string[] }
  /** Newly @mentioned in the description or in an edited comment (members only). */
  | { type: "mentioned"; userIds: string[]; commentId?: string };

export type NotifyContext = {
  db: Executor;
  orgId: string;
  actorId: string;
  ticket: { id: string; reporterId: string; assigneeId: string | null };
};

type Draft = { userId: string; type: NotificationType; data: Record<string, unknown> | null };

/** Who gets what for each event. The actor and duplicates are removed afterwards. */
function recipients(ticket: NotifyContext["ticket"], event: NotifyEvent): Draft[] {
  const watchers = [ticket.reporterId, ticket.assigneeId].filter((id) => id !== null);
  switch (event.type) {
    case "assigned":
      return [{ userId: event.assigneeId, type: "assigned", data: null }];
    case "status_changed":
      return watchers.map((userId) => ({
        userId,
        type: "status_changed",
        data: { from: event.from, to: event.to },
      }));
    case "commented": {
      const data = { commentId: event.commentId };
      const mentioned = new Set(event.mentionedIds);
      return [
        ...event.mentionedIds.map((userId): Draft => ({ userId, type: "mentioned", data })),
        // Someone both mentioned and watching gets only the `mentioned` one.
        ...watchers
          .filter((id) => !mentioned.has(id))
          .map((userId): Draft => ({ userId, type: "commented", data })),
      ];
    }
    case "mentioned":
      return event.userIds.map((userId) => ({
        userId,
        type: "mentioned",
        data: event.commentId ? { commentId: event.commentId } : { in: "description" },
      }));
  }
}

/**
 * Write in-app notifications for ticket events. Never notifies the actor; one person gets at most
 * one notification of each type per call.
 */
export async function notify(ctx: NotifyContext, events: NotifyEvent[]): Promise<void> {
  const seen = new Set<string>();
  const drafts = events
    .flatMap((event) => recipients(ctx.ticket, event))
    .filter((d) => {
      const key = `${d.userId}:${d.type}`;
      if (d.userId === ctx.actorId || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  if (drafts.length === 0) return;

  const now = Date.now();
  const rows = drafts.map((d) => ({
    id: crypto.randomUUID(),
    organizationId: ctx.orgId,
    userId: d.userId,
    actorId: ctx.actorId,
    ticketId: ctx.ticket.id,
    type: d.type,
    data: d.data ? JSON.stringify(d.data) : null,
    createdAt: now,
  }));
  await ctx.db.insert(notifications).values(rows);
}
