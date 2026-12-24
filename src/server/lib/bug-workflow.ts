import { and, desc, eq, exists, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { comments, projects, tickets } from "../db/schema";
import { logActivity } from "./activity";
import { forbidden, HttpError, notFound } from "./errors";
import { notify } from "./notify";
import { rankAtEnd } from "./ranks";

const openStatuses = ["todo", "in_progress"] as const;
const openBug = and(eq(tickets.type, "bug"), inArray(tickets.status, openStatuses));
const ticketScope = (orgId: string, ticketId: string) =>
  and(eq(tickets.organizationId, orgId), eq(tickets.id, ticketId), isNull(tickets.deletedAt));

export async function claimBug(db: Db, orgId: string, ticketId: string, userId: string) {
  const now = Date.now();
  return db.transaction(async (tx) => {
    const active = exists(
      tx
        .select({ id: projects.id })
        .from(projects)
        .where(
          and(
            eq(projects.id, tickets.projectId),
            eq(projects.organizationId, orgId),
            isNull(projects.archivedAt),
          ),
        ),
    );
    const [claimed] = await tx
      .update(tickets)
      .set({ assigneeId: userId, assignedById: userId, assignedAt: now, updatedAt: now })
      .where(and(ticketScope(orgId, ticketId), active, openBug, isNull(tickets.assigneeId)))
      .returning();
    if (claimed) {
      await logActivity(
        tx,
        [
          {
            orgId,
            ticketId,
            actorId: userId,
            action: "updated",
            field: "assignee",
            oldValue: null,
            newValue: userId,
          },
        ],
        now,
      );
      return claimed;
    }
    const [current] = await tx
      .select()
      .from(tickets)
      .where(and(ticketScope(orgId, ticketId), active));
    if (!current) throw notFound("Ticket not found.");
    if (
      current.type === "bug" &&
      (current.status === "todo" || current.status === "in_progress") &&
      current.assigneeId === userId
    )
      return current;
    throw new HttpError(409, "BUG_CLAIM_CONFLICT", "This bug is no longer available to claim.");
  });
}

/** The attached test result is reported by the connected tool. Ticket Desk records it with the move. */
export async function moveBugToReview(
  db: Db,
  orgId: string,
  ticketId: string,
  userId: string,
  testResult: string,
) {
  const now = Date.now();
  return db.transaction(async (tx) => {
    const [ticket] = await tx
      .select()
      .from(tickets)
      .where(ticketScope(orgId, ticketId))
      .for("update");
    if (!ticket) throw notFound("Ticket not found.");
    if (ticket.type !== "bug" || ticket.assigneeId !== userId) {
      throw forbidden("Only the assigned developer can send a bug to review.");
    }
    const [project] = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(
        and(
          eq(projects.id, ticket.projectId),
          eq(projects.organizationId, orgId),
          isNull(projects.archivedAt),
        ),
      )
      .for("share");
    if (!project) throw notFound("Project not found.");
    if (ticket.status === "in_review") return ticket;
    if (ticket.status === "done") throw new HttpError(409, "BUG_CLOSED", "This bug is done.");

    const [last] = await tx
      .select({ rank: tickets.rank })
      .from(tickets)
      .where(
        and(
          eq(tickets.organizationId, orgId),
          eq(tickets.projectId, ticket.projectId),
          eq(tickets.status, "in_review"),
          isNull(tickets.deletedAt),
          ne(tickets.id, ticket.id),
        ),
      )
      .orderBy(desc(tickets.rank))
      .limit(1);
    const [moved] = await tx
      .update(tickets)
      .set({
        status: "in_review",
        rank: rankAtEnd(last?.rank ?? null),
        updatedAt: now,
        completedAt: null,
        commentCount: sql`${tickets.commentCount} + 1`,
      })
      .where(ticketScope(orgId, ticketId))
      .returning();
    if (!moved) throw notFound("Ticket not found.");

    const commentId = crypto.randomUUID();
    const message = `Test result reported via API: ${testResult}`;
    const body = {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: message }] }],
    };
    await tx.insert(comments).values({
      id: commentId,
      organizationId: orgId,
      ticketId,
      authorId: userId,
      bodyJson: JSON.stringify(body),
      bodyText: message,
      createdAt: now,
    });
    const entry = { orgId, ticketId, actorId: userId };
    await logActivity(
      tx,
      [
        {
          ...entry,
          action: "updated",
          field: "status",
          oldValue: ticket.status,
          newValue: "in_review",
        },
        { ...entry, action: "commented", newValue: { commentId } },
      ],
      now,
    );
    await notify({ db: tx, orgId, actorId: userId, ticket }, [
      { type: "status_changed", from: ticket.status, to: "in_review" },
      { type: "commented", commentId, mentionedIds: [] },
    ]);
    return moved;
  });
}
