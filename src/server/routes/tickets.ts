import { and, asc, count, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  createTicketBodySchema,
  moveTicketBodySchema,
  searchQuerySchema,
  updateTicketBodySchema,
  type MoveTicketResponse,
  type SearchResult,
} from "@shared/schemas";
import { hasForeignImage, mentionIds, tiptapToText } from "@shared/tiptap";
import { ticketLabels, tickets } from "../db/schema";
import { findEditConflict, logActivity, type ActivityEntry } from "../lib/activity";
import { emailAssignee } from "../lib/assignment-email";
import { claimBug } from "../lib/bug-workflow";
import { createTicket } from "../lib/create-ticket";
import { forbidden, HttpError, validationError } from "../lib/errors";
import { notify, type NotifyEvent } from "../lib/notify";
import {
  assertCanDelete,
  assertLabelsInProject,
  assertMember,
  assertValidParent,
  filterMembers,
  getProject,
  getTicket,
  getTicketByKey,
  invalid,
  isAdmin,
} from "../lib/permissions";
import { rankAtEnd, rankBetween, rebalance } from "../lib/ranks";
import { requireSession } from "../lib/session";
import { similarityScore, titleKeywords } from "../lib/similar";
import { likeTerm, loadDetail } from "../lib/tickets";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";
import { ticketActivityRoutes } from "./activity";
import { ticketAttachmentsRoutes } from "./attachments";
import { ticketCommentsRoutes } from "./comments";
import { projectIdParam } from "./params";

/** Similar-title lookup: newest matching titles scored in JS, best few returned. */
const SIMILAR_CANDIDATES = 200;
const SIMILAR_LIMIT = 3;

const uniqueSorted = (ids: string[]) => [...new Set(ids)].sort();

/** One `deleted` / `restored` activity row for a ticket and each of its subtasks. */
function groupEntries(
  orgId: string,
  actorId: string,
  action: "deleted" | "restored",
  ticketId: string,
  children: { id: string }[],
): ActivityEntry[] {
  const entry = (id: string): ActivityEntry => ({ orgId, ticketId: id, actorId, action });
  return [entry(ticketId), ...children.map((t) => entry(t.id))];
}

/** Mounted at /api/projects/:projectId/tickets (session checked by the parent router). */
export const projectTicketsRoutes = new Hono<AppEnv>()
  .post("/", async (c) => {
    const input = await parseJson(c, createTicketBodySchema);
    const { db, orgId, user } = c.var;
    const project = await getProject(db, orgId, projectIdParam(c));

    const parentId = input.parentId ?? null;
    const type = input.type ?? (parentId ? "subtask" : user.defaultTicketType);
    if (type === "subtask" && !parentId) throw invalid("A subtask needs a parent ticket.");
    if (type !== "subtask" && parentId) throw invalid("Only subtasks can have a parent.");
    if (parentId) await assertValidParent(db, orgId, project.id, parentId);
    const assigneeId = input.assigneeId ?? null;
    if (assigneeId) await assertMember(db, orgId, assigneeId);
    const labelIds = uniqueSorted(input.labelIds ?? []);
    await assertLabelsInProject(db, orgId, project.id, labelIds);
    const mentioned = await filterMembers(db, orgId, mentionIds(input.descriptionJson));

    const { id } = await createTicket(
      db,
      { orgId, projectId: project.id, actorId: user.id },
      {
        type,
        title: input.title,
        status: input.status,
        priority: input.priority,
        assigneeId,
        parentId,
        descriptionJson: input.descriptionJson ?? null,
        labelIds,
        dueDate: input.dueDate,
      },
      { mentioned },
    );
    return c.json(await loadDetail(db, orgId, id), 201);
  })
  /** Duplicate warning in the New ticket modal: tickets of this project with a similar title. */
  .get("/similar", async (c) => {
    const query = searchQuerySchema.safeParse(c.req.query());
    if (!query.success) throw validationError(query.error);
    const { db, orgId } = c.var;
    const project = await getProject(db, orgId, projectIdParam(c));
    const keywords = titleKeywords(query.data.q);
    if (keywords.length < 2) return c.json<SearchResult[]>([]);

    const candidates = await db
      .select({
        id: tickets.id,
        number: tickets.number,
        title: tickets.title,
        status: tickets.status,
      })
      .from(tickets)
      .where(
        and(
          eq(tickets.organizationId, orgId),
          eq(tickets.projectId, project.id),
          isNull(tickets.deletedAt),
          or(...keywords.map((k) => sql`${tickets.title} ILIKE ${likeTerm(k)} ESCAPE '\\'`)),
        ),
      )
      .orderBy(desc(tickets.updatedAt))
      .limit(SIMILAR_CANDIDATES);

    // Stable sort keeps "most recently updated first" among equal scores.
    const body: SearchResult[] = candidates
      .map((t) => ({ t, score: similarityScore(keywords, t.title) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, SIMILAR_LIMIT)
      .map(({ t }) => ({
        id: t.id,
        key: `${project.key}-${t.number}`,
        title: t.title,
        status: t.status,
        projectKey: project.key,
      }));
    return c.json(body);
  });

export const ticketsRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .route("/:id/attachments", ticketAttachmentsRoutes)
  .route("/:id/comments", ticketCommentsRoutes)
  .route("/:id/activity", ticketActivityRoutes)
  .get("/:key", async (c) => {
    const { db, orgId } = c.var;
    const ticket = await getTicketByKey(db, orgId, c.req.param("key"));
    return c.json(await loadDetail(db, orgId, ticket.id));
  })
  .patch("/:id", async (c) => {
    const input = await parseJson(c, updateTicketBodySchema);
    const { db, orgId, user, role } = c.var;
    const id = c.req.param("id");
    if (input.claimUnassigned) {
      if (input.assigneeId !== user.id || Object.keys(input).length !== 2)
        throw invalid("A claim can only assign the bug to yourself.");
      await claimBug(db, orgId, id, user.id);
      return c.json(await loadDetail(db, orgId, id));
    }
    const ticket = await getTicket(db, orgId, id);
    if (input.reporterId !== undefined && !isAdmin(role)) {
      throw forbidden("Only admins can change the reporter.");
    }

    const now = Date.now();
    const changes: Partial<typeof tickets.$inferInsert> = {};
    const entries: ActivityEntry[] = [];
    const events: NotifyEvent[] = [];
    /** New label set, written in the same transaction as the ticket update. */
    let nextLabels: string[] | null = null;
    const log = (field: ActivityEntry["field"], oldValue?: unknown, newValue?: unknown) =>
      entries.push({
        orgId,
        ticketId: ticket.id,
        actorId: user.id,
        action: "updated",
        field,
        oldValue,
        newValue,
      });

    if (input.title !== undefined && input.title !== ticket.title) {
      changes.title = input.title;
      log("title", ticket.title, input.title);
    }
    if (input.descriptionJson !== undefined) {
      if (hasForeignImage(input.descriptionJson)) {
        throw invalid("Images in descriptions must be uploaded to the ticket.");
      }
      const json = input.descriptionJson ? JSON.stringify(input.descriptionJson) : null;
      if (json !== ticket.descriptionJson) {
        changes.descriptionJson = json;
        changes.descriptionText = input.descriptionJson
          ? tiptapToText(input.descriptionJson)
          : null;
        // The document itself is not copied into history; the entry records that it changed.
        log("description");
        const before = new Set(
          mentionIds(
            ticket.descriptionJson ? (JSON.parse(ticket.descriptionJson) as unknown) : null,
          ),
        );
        const added = await filterMembers(
          db,
          orgId,
          mentionIds(input.descriptionJson).filter((id) => !before.has(id)),
        );
        if (added.length > 0) events.push({ type: "mentioned", userIds: added });
      }
    }
    if (input.priority !== undefined && input.priority !== ticket.priority) {
      changes.priority = input.priority;
      log("priority", ticket.priority, input.priority);
    }
    if (input.dueDate !== undefined && input.dueDate !== ticket.dueDate) {
      changes.dueDate = input.dueDate;
      log("due_date", ticket.dueDate, input.dueDate);
    }
    if (input.assigneeId !== undefined && input.assigneeId !== ticket.assigneeId) {
      if (input.assigneeId) await assertMember(db, orgId, input.assigneeId);
      changes.assigneeId = input.assigneeId;
      changes.assignedById = input.assigneeId ? user.id : null;
      changes.assignedAt = input.assigneeId ? now : null;
      log("assignee", ticket.assigneeId, input.assigneeId);
      if (input.assigneeId) events.push({ type: "assigned", assigneeId: input.assigneeId });
    }
    if (input.reporterId !== undefined && input.reporterId !== ticket.reporterId) {
      await assertMember(db, orgId, input.reporterId);
      changes.reporterId = input.reporterId;
      log("reporter", ticket.reporterId, input.reporterId);
    }

    // Type and parent: only subtasks have a parent, and a subtask can't have subtasks.
    const nextType = input.type ?? ticket.type;
    const nextParent = input.parentId !== undefined ? input.parentId : ticket.parentId;
    if (nextType === "subtask" && !nextParent) throw invalid("A subtask needs a parent ticket.");
    if (nextType !== "subtask" && nextParent) {
      throw invalid("Only subtasks can have a parent. Clear the parent to change the type.");
    }
    if (nextType === "subtask" && ticket.type !== "subtask") {
      const [children] = await db
        .select({ n: count() })
        .from(tickets)
        .where(
          and(
            eq(tickets.organizationId, orgId),
            eq(tickets.parentId, ticket.id),
            isNull(tickets.deletedAt),
          ),
        );
      if ((children?.n ?? 0) > 0) throw invalid("A ticket with subtasks can't become a subtask.");
    }
    if (nextParent && nextParent !== ticket.parentId) {
      await assertValidParent(db, orgId, ticket.projectId, nextParent, ticket.id);
    }
    if (nextType !== ticket.type) {
      changes.type = nextType;
      log("type", ticket.type, nextType);
    }
    if (nextParent !== ticket.parentId) {
      changes.parentId = nextParent;
      log("parent", ticket.parentId, nextParent);
    }

    if (input.labelIds !== undefined) {
      const next = uniqueSorted(input.labelIds);
      const current = uniqueSorted(
        (
          await db
            .select({ labelId: ticketLabels.labelId })
            .from(ticketLabels)
            .where(eq(ticketLabels.ticketId, ticket.id))
        ).map((r) => r.labelId),
      );
      if (next.join(",") !== current.join(",")) {
        await assertLabelsInProject(db, orgId, ticket.projectId, next);
        nextLabels = next;
        log("labels", current, next);
      }
    }

    // Title/description: refuse to overwrite someone else's newer edit of the same field.
    const guarded = entries.flatMap((e) =>
      e.field === "title" || e.field === "description" ? [e.field] : [],
    );
    const baseUpdatedAt = input.baseUpdatedAt;

    if (entries.length > 0) {
      const labelsToWrite = nextLabels;
      await db.transaction(async (tx) => {
        if (baseUpdatedAt !== undefined && guarded.length > 0) {
          // Lock the ticket row so a parallel save can't slip in between the check and the write.
          await tx
            .select({ id: tickets.id })
            .from(tickets)
            .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)))
            .for("update");
          const conflict = await findEditConflict(tx, {
            orgId,
            ticketId: ticket.id,
            userId: user.id,
            fields: guarded,
            since: baseUpdatedAt,
          });
          if (conflict) {
            throw new HttpError(
              409,
              "EDIT_CONFLICT",
              `${conflict.name} changed the ${conflict.field ?? "ticket"} while you were editing.`,
            );
          }
        }
        await tx
          .update(tickets)
          .set({ ...changes, updatedAt: now })
          .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)));
        if (labelsToWrite) {
          await tx.delete(ticketLabels).where(eq(ticketLabels.ticketId, ticket.id));
          if (labelsToWrite.length > 0) {
            await tx
              .insert(ticketLabels)
              .values(labelsToWrite.map((labelId) => ({ ticketId: ticket.id, labelId })));
          }
        }
        await logActivity(tx, entries, now);
      });
      if (events.length > 0) {
        await notify(
          {
            db,
            orgId,
            actorId: user.id,
            ticket: {
              id: ticket.id,
              reporterId: changes.reporterId ?? ticket.reporterId,
              assigneeId: changes.assigneeId !== undefined ? changes.assigneeId : ticket.assigneeId,
            },
          },
          events,
        );
      }
      if (changes.assigneeId) {
        await emailAssignee(db, {
          orgId,
          ticketId: ticket.id,
          actorId: user.id,
          assigneeId: changes.assigneeId,
        });
      }
    }
    return c.json(await loadDetail(db, orgId, ticket.id));
  })
  .post("/:id/move", async (c) => {
    const input = await parseJson(c, moveTicketBodySchema);
    const { db, orgId, user } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id"));

    let rank: string | null;
    if (input.beforeRank === null && input.afterRank === null) {
      // No neighbours given (e.g. the panel's status dropdown): bottom of the target column.
      const [last] = await db
        .select({ rank: tickets.rank })
        .from(tickets)
        .where(
          and(
            eq(tickets.organizationId, orgId),
            eq(tickets.projectId, ticket.projectId),
            eq(tickets.status, input.status),
            ne(tickets.id, ticket.id),
          ),
        )
        .orderBy(desc(tickets.rank))
        .limit(1);
      rank = rankAtEnd(last?.rank ?? null);
    } else {
      try {
        rank = rankBetween(input.beforeRank, input.afterRank);
      } catch {
        throw invalid("Invalid rank.");
      }
    }

    let rebalanced: MoveTicketResponse["rebalanced"] = null;
    if (rank === null) {
      // Neighbours collide or are out of order (stale client): re-number the whole column.
      const column = await db
        .select({ id: tickets.id, rank: tickets.rank })
        .from(tickets)
        .where(
          and(
            eq(tickets.organizationId, orgId),
            eq(tickets.projectId, ticket.projectId),
            eq(tickets.status, input.status),
            isNull(tickets.deletedAt),
            ne(tickets.id, ticket.id),
          ),
        )
        .orderBy(asc(tickets.rank), asc(tickets.number));
      rebalanced = rebalance(column, ticket.id, input.beforeRank);
      rank = rebalanced.find((r) => r.id === ticket.id)?.rank ?? null;
    }
    if (rank === null) throw new HttpError(500, "INTERNAL", "Could not place the ticket.");

    const now = Date.now();
    const statusChanged = input.status !== ticket.status;
    const completedAt =
      input.status !== "done" ? null : statusChanged ? now : (ticket.completedAt ?? now);
    const others = rebalanced?.filter((r) => r.id !== ticket.id) ?? [];
    await db.transaction(async (tx) => {
      await tx
        .update(tickets)
        .set({
          status: input.status,
          rank,
          completedAt,
          // Reordering inside a column is not a ticket change: no history row, no updatedAt bump.
          ...(statusChanged && { updatedAt: now }),
        })
        .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)));
      // One UPDATE … CASE per 500 cards instead of one statement per card.
      for (let i = 0; i < others.length; i += 500) {
        const part = others.slice(i, i + 500);
        const cases = sql.join(
          part.map((r) => sql`WHEN ${r.id}::text THEN ${r.rank}::text`),
          sql` `,
        );
        await tx
          .update(tickets)
          .set({ rank: sql`CASE ${tickets.id} ${cases} END` })
          .where(
            and(
              eq(tickets.organizationId, orgId),
              inArray(
                tickets.id,
                part.map((r) => r.id),
              ),
            ),
          );
      }
      if (statusChanged) {
        await logActivity(
          tx,
          [
            {
              orgId,
              ticketId: ticket.id,
              actorId: user.id,
              action: "updated",
              field: "status",
              oldValue: ticket.status,
              newValue: input.status,
            },
          ],
          now,
        );
      }
    });

    if (statusChanged) {
      await notify(
        {
          db,
          orgId,
          actorId: user.id,
          ticket: { id: ticket.id, reporterId: ticket.reporterId, assigneeId: ticket.assigneeId },
        },
        [{ type: "status_changed", from: ticket.status, to: input.status }],
      );
    }
    const body: MoveTicketResponse = { id: ticket.id, status: input.status, rank, rebalanced };
    return c.json(body);
  })
  .delete("/:id", async (c) => {
    const { db, orgId, user, role } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id"));
    assertCanDelete(ticket, user.id, role);

    const children = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(
        and(
          eq(tickets.organizationId, orgId),
          eq(tickets.parentId, ticket.id),
          isNull(tickets.deletedAt),
        ),
      );
    const now = Date.now();
    // Subtasks get the same deleted_at, so restore brings back exactly this group.
    await db.transaction(async (tx) => {
      await tx
        .update(tickets)
        .set({ deletedAt: now })
        .where(
          and(
            eq(tickets.organizationId, orgId),
            isNull(tickets.deletedAt),
            or(eq(tickets.id, ticket.id), eq(tickets.parentId, ticket.id)),
          ),
        );
      await logActivity(tx, groupEntries(orgId, user.id, "deleted", ticket.id, children), now);
    });
    return c.json({ ok: true as const });
  })
  .post("/:id/restore", async (c) => {
    const { db, orgId, user, role } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id"), { includeDeleted: true });
    assertCanDelete(ticket, user.id, role);
    const deletedAt = ticket.deletedAt;
    if (deletedAt === null) return c.json(await loadDetail(db, orgId, ticket.id));

    if (ticket.parentId) {
      const parent = await getTicket(db, orgId, ticket.parentId, { includeDeleted: true });
      if (parent.deletedAt !== null) {
        throw new HttpError(409, "PARENT_DELETED", "Restore the parent ticket first.");
      }
    }
    const groupDeleted = and(
      eq(tickets.organizationId, orgId),
      eq(tickets.deletedAt, deletedAt),
      or(eq(tickets.id, ticket.id), eq(tickets.parentId, ticket.id)),
    );
    const children = await db
      .select({ id: tickets.id })
      .from(tickets)
      .where(and(groupDeleted, ne(tickets.id, ticket.id)));
    const now = Date.now();
    await db.transaction(async (tx) => {
      await tx.update(tickets).set({ deletedAt: null }).where(groupDeleted);
      await logActivity(tx, groupEntries(orgId, user.id, "restored", ticket.id, children), now);
    });
    return c.json(await loadDetail(db, orgId, ticket.id));
  });
