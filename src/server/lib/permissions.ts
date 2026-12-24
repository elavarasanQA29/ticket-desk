/**
 * Org-scoped lookups and permission checks. Every id that comes from the client goes through one
 * of these: a row from another organization is reported as 404 so we never reveal it exists.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { Role } from "@shared/schemas";
import type { Db, Executor } from "../db/client";
import { labels, member, projects, tickets } from "../db/schema";
import { forbidden, HttpError, notFound } from "./errors";

export const invalid = (message: string) => new HttpError(400, "VALIDATION", message);

export const isAdmin = (role: Role) => role === "admin" || role === "owner";

export async function getProject(db: Db, orgId: string, projectId: string) {
  const project = await db.query.projects.findFirst({
    where: and(eq(projects.id, projectId), eq(projects.organizationId, orgId)),
  });
  if (!project) throw notFound("Project not found.");
  return project;
}

export type TicketRow = typeof tickets.$inferSelect;

/** Alive ticket by id. `includeDeleted` is for restore. */
export async function getTicket(
  db: Db,
  orgId: string,
  id: string,
  { includeDeleted = false } = {},
): Promise<TicketRow> {
  const ticket = await db.query.tickets.findFirst({
    where: and(
      eq(tickets.id, id),
      eq(tickets.organizationId, orgId),
      includeDeleted ? undefined : isNull(tickets.deletedAt),
    ),
  });
  if (!ticket) throw notFound("Ticket not found.");
  return ticket;
}

const TICKET_KEY = /^([A-Za-z]{2,6})-(\d{1,9})$/;

/** Parse `WEB-12` (case-insensitive) into project key + number. */
export function parseTicketKey(key: string): { projectKey: string; number: number } | null {
  const match = TICKET_KEY.exec(key.trim());
  if (!match?.[1] || !match[2]) return null;
  return { projectKey: match[1].toUpperCase(), number: Number(match[2]) };
}

const TICKET_NUMBER = /^#?(\d{1,9})$/;

/** Parse a bare ticket number typed in search: `70` or `#70`. */
export function parseTicketNumber(q: string): number | null {
  const match = TICKET_NUMBER.exec(q.trim());
  return match?.[1] ? Number(match[1]) : null;
}

/** Alive ticket by key, e.g. `web-12`. */
export async function getTicketByKey(db: Db, orgId: string, key: string): Promise<TicketRow> {
  const parsed = parseTicketKey(key);
  if (!parsed) throw notFound("Ticket not found.");
  const [row] = await db
    .select({ ticket: tickets })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(
      and(
        eq(tickets.organizationId, orgId),
        eq(projects.organizationId, orgId),
        eq(projects.key, parsed.projectKey),
        eq(tickets.number, parsed.number),
        isNull(tickets.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Ticket not found.");
  return row.ticket;
}

/** The user must be a member of the organization (assignee, reporter). */
export async function assertMember(db: Db, orgId: string, userId: string) {
  const row = await db.query.member.findFirst({
    where: and(eq(member.organizationId, orgId), eq(member.userId, userId)),
    columns: { id: true },
  });
  if (!row) throw notFound("Member not found.");
}

/** Every label must belong to the ticket's project (and so to the organization). */
export async function assertLabelsInProject(
  db: Db,
  orgId: string,
  projectId: string,
  labelIds: string[],
) {
  if (labelIds.length === 0) return;
  const rows = await db
    .select({ id: labels.id })
    .from(labels)
    .where(
      and(
        eq(labels.organizationId, orgId),
        eq(labels.projectId, projectId),
        inArray(labels.id, labelIds),
      ),
    );
  if (rows.length !== new Set(labelIds).size) throw notFound("Label not found.");
}

/**
 * A valid parent for a subtask: alive, in the same project, not itself a subtask (one level only),
 * and not the ticket itself.
 */
export async function assertValidParent(
  db: Db,
  orgId: string,
  projectId: string,
  parentId: string,
  childId?: string,
) {
  if (parentId === childId) throw invalid("A ticket can't be its own parent.");
  const parent = await getTicket(db, orgId, parentId);
  if (parent.projectId !== projectId) throw notFound("Ticket not found.");
  if (parent.type === "subtask") throw invalid("A subtask can't have its own subtasks.");
  return parent;
}

/** Members delete only what they created; admins delete anything. */
export function assertCanDelete(ticket: TicketRow, userId: string, role: Role) {
  if (ticket.createdBy !== userId && !isAdmin(role)) {
    throw forbidden("Only the creator or an admin can do this.");
  }
}

/** The ids (from @mentions) that belong to members of the organization; the rest are dropped. */
export async function filterMembers(
  db: Executor,
  orgId: string,
  userIds: string[],
): Promise<string[]> {
  if (userIds.length === 0) return [];
  const rows = await db
    .select({ userId: member.userId })
    .from(member)
    .where(and(eq(member.organizationId, orgId), inArray(member.userId, userIds.slice(0, 50))));
  const ok = new Set(rows.map((r) => r.userId));
  return userIds.filter((id) => ok.has(id));
}
