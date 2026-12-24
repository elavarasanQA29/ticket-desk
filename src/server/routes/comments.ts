/** Comments + @mentions. */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  commentBodySchema,
  type CommentDto,
  type CommentsResponse,
  type TiptapDoc,
  type UserLite,
} from "@shared/schemas";
import { hasForeignImage, imageAttachmentIds, mentionIds, tiptapToText } from "@shared/tiptap";
import type { Db, Executor } from "../db/client";
import { attachments, comments, tickets, user } from "../db/schema";
import { logActivity } from "../lib/activity";
import { forbidden, notFound } from "../lib/errors";
import { notify } from "../lib/notify";
import { filterMembers, getTicket, invalid, isAdmin, type TicketRow } from "../lib/permissions";
import { requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

type CommentRow = typeof comments.$inferSelect;

export const lite = (u: {
  id: string;
  name: string;
  email: string;
  image?: string | null;
}): UserLite => ({
  id: u.id,
  name: u.name,
  email: u.email,
  image: u.image ?? null,
});

function toDto(row: CommentRow, author: UserLite): CommentDto {
  return {
    id: row.id,
    ticketId: row.ticketId,
    author,
    bodyJson: JSON.parse(row.bodyJson) as unknown,
    createdAt: row.createdAt,
    editedAt: row.editedAt,
  };
}

/** Plain text of a comment body; a comment needs text or at least one inline image. */
function bodyText(doc: TiptapDoc): string {
  if (hasForeignImage(doc)) throw invalid("Images in comments must be uploaded to the ticket.");
  const text = tiptapToText(doc);
  if (text.trim() === "" && imageAttachmentIds(doc).length === 0) {
    throw invalid("Write something first.");
  }
  return text;
}

/**
 * Images pasted into a comment are uploaded to the ticket before the comment exists. Link the
 * ones the body shows to the comment (only unlinked, alive attachments of this ticket).
 */
async function linkImages(
  db: Executor,
  orgId: string,
  ticketId: string,
  commentId: string,
  doc: TiptapDoc,
) {
  const ids = imageAttachmentIds(doc).slice(0, 50);
  if (ids.length === 0) return;
  await db
    .update(attachments)
    .set({ commentId })
    .where(
      and(
        eq(attachments.organizationId, orgId),
        eq(attachments.ticketId, ticketId),
        inArray(attachments.id, ids),
        isNull(attachments.commentId),
        isNull(attachments.deletedAt),
      ),
    );
}

/** Alive comment on an alive ticket of the organization, else 404. */
async function getComment(db: Db, orgId: string, id: string) {
  const [row] = await db
    .select({ comment: comments, ticket: tickets })
    .from(comments)
    .innerJoin(tickets, eq(tickets.id, comments.ticketId))
    .where(
      and(
        eq(comments.id, id),
        eq(comments.organizationId, orgId),
        isNull(comments.deletedAt),
        eq(tickets.organizationId, orgId),
        isNull(tickets.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Comment not found.");
  return row;
}

/** Adds a comment by `author` to an alive ticket of the organization (activity + notifications). */
export async function createComment(
  db: Db,
  orgId: string,
  ticket: TicketRow,
  author: UserLite,
  bodyJson: TiptapDoc,
): Promise<CommentDto> {
  const text = bodyText(bodyJson);
  const mentioned = await filterMembers(db, orgId, mentionIds(bodyJson));

  const id = crypto.randomUUID();
  const now = Date.now();
  const row: CommentRow = {
    id,
    organizationId: orgId,
    ticketId: ticket.id,
    authorId: author.id,
    bodyJson: JSON.stringify(bodyJson),
    bodyText: text,
    createdAt: now,
    editedAt: null,
    deletedAt: null,
  };
  await db.transaction(async (tx) => {
    await tx.insert(comments).values(row);
    await tx
      .update(tickets)
      .set({ commentCount: sql`${tickets.commentCount} + 1`, updatedAt: now })
      .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)));
    await linkImages(tx, orgId, ticket.id, id, bodyJson);
    await logActivity(
      tx,
      [
        {
          orgId,
          ticketId: ticket.id,
          actorId: author.id,
          action: "commented",
          newValue: { commentId: id },
        },
      ],
      now,
    );
  });

  await notify(
    {
      db,
      orgId,
      actorId: author.id,
      ticket: { id: ticket.id, reporterId: ticket.reporterId, assigneeId: ticket.assigneeId },
    },
    [{ type: "commented", commentId: id, mentionedIds: mentioned }],
  );
  return toDto(row, author);
}

/** Mounted at /api/tickets/:id/comments (session checked by ticketsRoutes). */
export const ticketCommentsRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const { db, orgId } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id") ?? "");
    const rows = await db
      .select({ comment: comments, author: user })
      .from(comments)
      .innerJoin(user, eq(user.id, comments.authorId))
      .where(
        and(
          eq(comments.organizationId, orgId),
          eq(comments.ticketId, ticket.id),
          isNull(comments.deletedAt),
        ),
      )
      .orderBy(asc(comments.createdAt), asc(comments.id));
    const body: CommentsResponse = { comments: rows.map((r) => toDto(r.comment, lite(r.author))) };
    return c.json(body);
  })
  .post("/", async (c) => {
    const { bodyJson } = await parseJson(c, commentBodySchema);
    const { db, orgId, user: me } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id") ?? "");
    return c.json(await createComment(db, orgId, ticket, lite(me), bodyJson), 201);
  });

/** /api/comments/:id — edit (author only) and delete (author or admin). */
export const commentsRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .patch("/:id", async (c) => {
    const { bodyJson } = await parseJson(c, commentBodySchema);
    const { db, orgId, user: me } = c.var;
    const { comment, ticket } = await getComment(db, orgId, c.req.param("id"));
    if (comment.authorId !== me.id) throw forbidden("Only the author can edit this comment.");

    const text = bodyText(bodyJson);
    const json = JSON.stringify(bodyJson);
    if (json === comment.bodyJson) return c.json(toDto(comment, lite(me)));
    const before = new Set(mentionIds(JSON.parse(comment.bodyJson) as unknown));
    const added = await filterMembers(
      db,
      orgId,
      mentionIds(bodyJson).filter((uid) => !before.has(uid)),
    );

    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(comments)
        .set({ bodyJson: json, bodyText: text, editedAt: now })
        .where(and(eq(comments.id, comment.id), eq(comments.organizationId, orgId)));
      await linkImages(tx, orgId, ticket.id, comment.id, bodyJson);
    });

    if (added.length > 0) {
      await notify(
        {
          db,
          orgId,
          actorId: me.id,
          ticket: { id: ticket.id, reporterId: ticket.reporterId, assigneeId: ticket.assigneeId },
        },
        [{ type: "mentioned", userIds: added, commentId: comment.id }],
      );
    }
    return c.json(toDto({ ...comment, bodyJson: json, bodyText: text, editedAt: now }, lite(me)));
  })
  .delete("/:id", async (c) => {
    const { db, orgId, user: me, role } = c.var;
    const { comment, ticket } = await getComment(db, orgId, c.req.param("id"));
    if (comment.authorId !== me.id && !isAdmin(role)) {
      throw forbidden("Only the author or an admin can delete this.");
    }
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx
        .update(comments)
        .set({ deletedAt: now })
        .where(and(eq(comments.id, comment.id), eq(comments.organizationId, orgId)));
      await tx
        .update(tickets)
        .set({ commentCount: sql`greatest(${tickets.commentCount} - 1, 0)`, updatedAt: now })
        .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)));
      await logActivity(
        tx,
        [
          {
            orgId,
            ticketId: ticket.id,
            actorId: me.id,
            action: "comment_deleted",
            oldValue: { commentId: comment.id },
          },
        ],
        now,
      );
    });
    return c.json({ ok: true as const });
  });
