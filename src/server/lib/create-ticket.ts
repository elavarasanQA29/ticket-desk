import { and, desc, eq, sql } from "drizzle-orm";
import type { TicketPriority, TicketStatus, TicketType, TiptapDoc } from "@shared/schemas";
import { hasForeignImage, tiptapToText } from "@shared/tiptap";
import type { Db } from "../db/client";
import { projects, ticketLabels, tickets } from "../db/schema";
import { logActivity } from "./activity";
import { emailAssignee } from "./assignment-email";
import { notFound } from "./errors";
import { notify, type NotifyEvent } from "./notify";
import { invalid } from "./permissions";
import { rankAtEnd } from "./ranks";

type TicketInput = {
  type: TicketType;
  title: string;
  status?: TicketStatus;
  priority?: TicketPriority;
  assigneeId: string | null;
  parentId?: string | null;
  descriptionJson: TiptapDoc | null;
  labelIds: string[];
  dueDate?: string | null;
};

/**
 * Insert a ticket at the end of its column, with its history row, labels and notifications
 * (in-app, plus an email to the assignee).
 * The caller checks project, assignee, parent, labels and mentions belong to the organization.
 * `apiKey` marks a ticket created through POST /api/v1/tickets in its history. Its record id is
 * kept too, so only that key may add evidence later (routes/bug-attachments.ts); the activity API
 * leaves the id out.
 */
export async function createTicket(
  db: Db,
  { orgId, projectId, actorId }: { orgId: string; projectId: string; actorId: string },
  input: TicketInput,
  { mentioned = [], apiKey }: { mentioned?: string[]; apiKey?: { id: string; name: string } } = {},
): Promise<{ id: string; number: number }> {
  const doc = input.descriptionJson;
  if (hasForeignImage(doc)) throw invalid("Images in descriptions must be uploaded to the ticket.");
  const status = input.status ?? "todo";
  const [last] = await db
    .select({ rank: tickets.rank })
    .from(tickets)
    .where(
      and(
        eq(tickets.organizationId, orgId),
        eq(tickets.projectId, projectId),
        eq(tickets.status, status),
      ),
    )
    .orderBy(desc(tickets.rank))
    .limit(1);

  const id = crypto.randomUUID();
  const now = Date.now();
  const assigneeId = input.assigneeId;

  const number = await db.transaction(async (tx) => {
    // Atomic number allocation: the UPDATE locks the project row until the transaction ends, so
    // parallel creates get unique, consecutive numbers.
    const [counter] = await tx
      .update(projects)
      .set({ ticketCounter: sql`${projects.ticketCounter} + 1` })
      .where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId)))
      .returning({ number: projects.ticketCounter });
    if (!counter) throw notFound("Project not found.");
    await tx.insert(tickets).values({
      id,
      organizationId: orgId,
      projectId,
      number: counter.number,
      type: input.type,
      parentId: input.parentId ?? null,
      title: input.title,
      descriptionJson: doc ? JSON.stringify(doc) : null,
      descriptionText: doc ? tiptapToText(doc) : null,
      status,
      priority: input.priority ?? "medium",
      assigneeId,
      assignedById: assigneeId ? actorId : null,
      assignedAt: assigneeId ? now : null,
      reporterId: actorId,
      createdBy: actorId,
      dueDate: input.dueDate ?? null,
      rank: rankAtEnd(last?.rank ?? null),
      completedAt: status === "done" ? now : null,
      createdAt: now,
      updatedAt: now,
    });
    await logActivity(
      tx,
      [
        {
          orgId,
          ticketId: id,
          actorId,
          action: "created",
          newValue: apiKey ? { apiKeyName: apiKey.name, apiKeyId: apiKey.id } : undefined,
        },
      ],
      now,
    );
    if (input.labelIds.length > 0) {
      await tx
        .insert(ticketLabels)
        .values(input.labelIds.map((labelId) => ({ ticketId: id, labelId })));
    }
    return counter.number;
  });

  const events: NotifyEvent[] = [];
  if (assigneeId) events.push({ type: "assigned", assigneeId });
  if (mentioned.length > 0) events.push({ type: "mentioned", userIds: mentioned });
  if (events.length > 0) {
    await notify({ db, orgId, actorId, ticket: { id, reporterId: actorId, assigneeId } }, events);
  }
  if (assigneeId) await emailAssignee(db, { orgId, ticketId: id, actorId, assigneeId });
  return { id, number };
}
