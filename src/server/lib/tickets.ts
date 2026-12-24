/** Builds TicketCard / TicketDetail responses. */
import { and, asc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { AttachmentDto, LabelDto, TicketCard, TicketDetail, UserLite } from "@shared/schemas";
import { removeForeignImages } from "@shared/tiptap";
import type { Db } from "../db/client";
import { attachments, labels, projects, ticketLabels, tickets, user } from "../db/schema";
import { notFound } from "./errors";
import { parseTicketKey, parseTicketNumber } from "./permissions";

export const DAY_MS = 24 * 60 * 60 * 1000;

/** `%term%` for ILIKE with the wildcards in `term` escaped. Use with `ESCAPE '\'`. */
export function likeTerm(term: string) {
  return `%${term.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/**
 * Done tickets finished before `cutoff` (or with no finish time) leave the board: they are
 * listed on the project's Archive page instead. Nothing is deleted.
 */
export function archivedDone(cutoff: number) {
  return and(
    eq(tickets.status, "done"),
    or(isNull(tickets.completedAt), lt(tickets.completedAt, cutoff)),
  );
}

/** Title, description, ticket key (e.g. WEB-12) or bare number (12, #12) of a ticket in project `projectKey`. */
export function ticketSearch(q: string, projectKey: string) {
  const term = likeTerm(q);
  const key = parseTicketKey(q);
  const number = parseTicketNumber(q);
  return or(
    sql`${tickets.title} ILIKE ${term} ESCAPE '\\'`,
    sql`${tickets.descriptionText} ILIKE ${term} ESCAPE '\\'`,
    key && key.projectKey === projectKey ? eq(tickets.number, key.number) : undefined,
    number !== null ? eq(tickets.number, number) : undefined,
  );
}

/** Keeps each query's bound parameters well under Postgres' limit; id lists are queried in chunks. */
const CHUNK = 1000;
function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

const assignee = alias(user, "assignee");
const parent = alias(tickets, "parent");

const toUserLite = (u: { id: string; name: string; email: string; image: string | null }) => ({
  id: u.id,
  name: u.name,
  email: u.email,
  image: u.image,
});

/**
 * Cards for the tickets matching `where` (always combined with the org filter), sorted by rank.
 * The caller decides whether deleted tickets are excluded.
 */
export async function loadCards(
  db: Db,
  orgId: string,
  where: SQL | undefined,
): Promise<TicketCard[]> {
  const rows = await db
    .select({
      ticket: tickets,
      projectKey: projects.key,
      assignee: {
        id: assignee.id,
        name: assignee.name,
        email: assignee.email,
        image: assignee.image,
      },
      parentNumber: parent.number,
    })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
    .leftJoin(parent, eq(parent.id, tickets.parentId))
    .where(and(eq(tickets.organizationId, orgId), where))
    .orderBy(asc(tickets.rank), asc(tickets.number));

  const ids = rows.map((r) => r.ticket.id);
  const labelsByTicket = new Map<string, LabelDto[]>();
  const subtasksByParent = new Map<string, { done: number; total: number }>();

  for (const part of chunks(ids)) {
    const [labelRows, subtaskRows] = await Promise.all([
      db
        .select({
          ticketId: ticketLabels.ticketId,
          id: labels.id,
          name: labels.name,
          color: labels.color,
        })
        .from(ticketLabels)
        .innerJoin(labels, eq(labels.id, ticketLabels.labelId))
        .where(and(eq(labels.organizationId, orgId), inArray(ticketLabels.ticketId, part)))
        .orderBy(asc(labels.name)),
      db
        .select({
          parentId: tickets.parentId,
          // Postgres returns count/sum as bigint (a string in JS): cast to int.
          total: sql<number>`count(*)::int`,
          done: sql<number>`sum(case when ${tickets.status} = 'done' then 1 else 0 end)::int`,
        })
        .from(tickets)
        .where(
          and(
            eq(tickets.organizationId, orgId),
            inArray(tickets.parentId, part),
            isNull(tickets.deletedAt),
          ),
        )
        .groupBy(tickets.parentId),
    ]);
    for (const { ticketId, ...label } of labelRows) {
      const list = labelsByTicket.get(ticketId) ?? [];
      list.push(label);
      labelsByTicket.set(ticketId, list);
    }
    for (const s of subtaskRows) {
      if (s.parentId) subtasksByParent.set(s.parentId, { done: s.done, total: s.total });
    }
  }

  return rows.map(({ ticket: t, projectKey, assignee: a, parentNumber }) => ({
    id: t.id,
    key: `${projectKey}-${t.number}`,
    number: t.number,
    projectId: t.projectId,
    type: t.type,
    title: t.title,
    status: t.status,
    priority: t.priority,
    assignee: a ? toUserLite(a) : null,
    labels: labelsByTicket.get(t.id) ?? [],
    dueDate: t.dueDate,
    rank: t.rank,
    commentCount: t.commentCount,
    attachmentCount: t.attachmentCount,
    subtasks: subtasksByParent.get(t.id) ?? { done: 0, total: 0 },
    parentKey: parentNumber === null ? null : `${projectKey}-${parentNumber}`,
    updatedAt: t.updatedAt,
    completedAt: t.completedAt,
  }));
}

/** Full ticket for the detail panel. 404 if missing, deleted or in another organization. */
export async function loadDetail(db: Db, orgId: string, ticketId: string): Promise<TicketDetail> {
  const alive = and(eq(tickets.id, ticketId), isNull(tickets.deletedAt));
  const [card] = await loadCards(db, orgId, alive);
  const row = await db.query.tickets.findFirst({
    where: and(alive, eq(tickets.organizationId, orgId)),
  });
  if (!card || !row) throw notFound("Ticket not found.");

  const userIds = [...new Set([row.reporterId, row.assignedById].filter((id) => id !== null))];
  const [users, parentRow, subtaskList, attachmentRows] = await Promise.all([
    db.select().from(user).where(inArray(user.id, userIds)),
    row.parentId
      ? db.query.tickets.findFirst({
          where: and(eq(tickets.id, row.parentId), eq(tickets.organizationId, orgId)),
          columns: { id: true, number: true, title: true },
        })
      : undefined,
    loadCards(db, orgId, and(eq(tickets.parentId, row.id), isNull(tickets.deletedAt))),
    db
      .select({ attachment: attachments, uploader: user })
      .from(attachments)
      .innerJoin(user, eq(user.id, attachments.uploadedBy))
      .where(
        and(
          eq(attachments.organizationId, orgId),
          eq(attachments.ticketId, row.id),
          isNull(attachments.deletedAt),
        ),
      )
      .orderBy(asc(attachments.createdAt)),
  ]);

  const byId = new Map(users.map((u) => [u.id, toUserLite(u)]));
  const reporter = byId.get(row.reporterId);
  if (!reporter) throw notFound("Ticket not found.");
  const projectKey = card.key.slice(0, card.key.lastIndexOf("-"));

  return {
    ...card,
    descriptionJson:
      row.descriptionJson === null ? null : removeForeignImages(JSON.parse(row.descriptionJson)),
    reporter,
    assignedBy: row.assignedById ? (byId.get(row.assignedById) ?? null) : null,
    assignedAt: row.assignedAt,
    createdAt: row.createdAt,
    parent: parentRow
      ? { id: parentRow.id, key: `${projectKey}-${parentRow.number}`, title: parentRow.title }
      : null,
    subtaskList: subtaskList.sort((a, b) => a.number - b.number),
    attachments: attachmentRows.map(({ attachment: a, uploader }): AttachmentDto => ({
      id: a.id,
      fileName: a.fileName,
      contentType: a.contentType,
      sizeBytes: a.sizeBytes,
      width: a.width,
      height: a.height,
      uploadedBy: toUserLite(uploader) satisfies UserLite,
      createdAt: a.createdAt,
      commentId: a.commentId,
      url: `/api/attachments/${a.id}/content`,
    })),
  };
}
