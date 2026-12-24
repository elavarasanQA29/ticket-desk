import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import {
  projectKeySchema,
  ticketPrioritySchema,
  ticketStatusSchema,
  ticketTitleSchema,
  tiptapDocSchema,
} from "@shared/schemas";
import { hasForeignImage, mentionIds, removeForeignImages, tiptapToText } from "@shared/tiptap";
import type { Executor } from "../db/client";
import { attachments, projects, tickets, user } from "../db/schema";
import { env } from "../env";
import { logActivity, type ActivityEntry } from "../lib/activity";
import { authenticateApiKey } from "../lib/api-keys";
import { claimBug, moveBugToReview } from "../lib/bug-workflow";
import { errorJson, forbidden, HttpError, notFound, validationError } from "../lib/errors";
import { signDownload } from "../lib/files";
import { notify } from "../lib/notify";
import { filterMembers, invalid, parseTicketKey, type TicketRow } from "../lib/permissions";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";
import { contentDisposition } from "./attachments";
import { createComment, lite } from "./comments";

const PAGE_SIZE = 30;
const listBugsQuery = z.strictObject({
  board: projectKeySchema.default("WEB"),
  status: ticketStatusSchema.optional(),
  mine: z.enum(["true", "false"]).optional(),
  offset: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().max(100_000))
    .default(0),
});

const updateBugBody = z
  .strictObject({
    title: ticketTitleSchema.optional(),
    priority: ticketPrioritySchema.optional(),
    descriptionJson: tiptapDocSchema.nullable().optional(),
    baseUpdatedAt: z.number().int().nonnegative().optional(),
  })
  .refine(
    ({ title, priority, descriptionJson }) =>
      title !== undefined || priority !== undefined || descriptionJson !== undefined,
    { error: "Nothing to update." },
  );

const commentBugBody = z.strictObject({ bodyJson: tiptapDocSchema });

const reviewBugBody = z.strictObject({
  testsPassed: z.literal(true),
  testResult: z.string().trim().min(1).max(400),
});

type BugApiEnv = {
  Variables: AppEnv["Variables"] & { bugApiKey: { orgId: string; userId: string } };
};

// Attach this to individual routes so ordinary keys can still file tickets and upload evidence.
const requireBugWorkflowKey = createMiddleware<BugApiEnv>(async (c, next) => {
  const key = await authenticateApiKey(c.var.db, c.req.header("Authorization"));
  if ("retryAfter" in key) {
    c.header("Retry-After", String(key.retryAfter));
    return errorJson(c, 429, "RATE_LIMITED", "Too many requests.");
  }
  if (!key.bugWorkflow) throw forbidden("A bug workflow key is required.");
  c.set("bugApiKey", key);
  await next();
});

const activeProject = (orgId: string) =>
  and(eq(projects.organizationId, orgId), isNull(projects.archivedAt));

async function findBug(db: Executor, orgId: string, rawKey: string, lock = false) {
  const parsed = parseTicketKey(rawKey);
  if (!parsed) throw notFound("Ticket not found.");
  const query = db
    .select({ ticket: tickets })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .where(
      and(
        activeProject(orgId),
        eq(projects.key, parsed.projectKey),
        eq(tickets.organizationId, orgId),
        eq(tickets.type, "bug"),
        eq(tickets.number, parsed.number),
        isNull(tickets.deletedAt),
      ),
    )
    .limit(1);
  const [row] = await (lock ? query.for("update", { of: tickets }) : query);
  if (!row) throw notFound("Ticket not found.");
  return { ticket: row.ticket, key: `${parsed.projectKey}-${row.ticket.number}` };
}

const attachmentScope = (ticket: TicketRow) =>
  and(
    eq(attachments.organizationId, ticket.organizationId),
    eq(attachments.ticketId, ticket.id),
    isNull(attachments.deletedAt),
  );

async function bugDetail(db: Executor, key: string, ticket: TicketRow) {
  const [assignee, files] = await Promise.all([
    ticket.assigneeId
      ? db.query.user.findFirst({
          columns: { id: true, name: true },
          where: eq(user.id, ticket.assigneeId),
        })
      : null,
    db
      .select({
        id: attachments.id,
        fileName: attachments.fileName,
        contentType: attachments.contentType,
        sizeBytes: attachments.sizeBytes,
      })
      .from(attachments)
      .where(attachmentScope(ticket))
      .orderBy(asc(attachments.createdAt), asc(attachments.id)),
  ]);
  const descriptionJson = ticket.descriptionJson
    ? removeForeignImages(JSON.parse(ticket.descriptionJson))
    : null;
  const projectKey = key.slice(0, key.lastIndexOf("-"));
  const { APP_URL } = env();
  return {
    key,
    url: new URL(`/p/${projectKey}/t/${key}`, APP_URL).href,
    title: ticket.title,
    status: ticket.status,
    priority: ticket.priority,
    description: ticket.descriptionText ?? tiptapToText(descriptionJson),
    descriptionJson,
    assignee: assignee ?? null,
    updatedAt: ticket.updatedAt,
    attachments: files.map((file) => ({
      ...file,
      url: new URL(`/api/v1/tickets/${key}/attachments/${file.id}/content`, APP_URL).href,
    })),
  };
}

export const bugProjectRoutes = new Hono<BugApiEnv>().get("/", requireBugWorkflowKey, async (c) => {
  const { db, bugApiKey } = c.var;
  const rows = await db
    .select({ key: projects.key, name: projects.name })
    .from(projects)
    .where(activeProject(bugApiKey.orgId))
    .orderBy(asc(projects.name), asc(projects.key));
  return c.json({ projects: rows });
});

export const bugWorkflowRoutes = new Hono<BugApiEnv>()
  .get("/", requireBugWorkflowKey, async (c) => {
    const query = listBugsQuery.safeParse(c.req.query());
    if (!query.success) throw validationError(query.error);
    const { board, status, mine, offset } = query.data;
    const {
      db,
      bugApiKey: { orgId, userId },
    } = c.var;
    const project = await db.query.projects.findFirst({
      columns: { id: true },
      where: and(activeProject(orgId), eq(projects.key, board)),
    });
    if (!project) throw notFound("Project not found.");

    const rows = await db
      .select({
        number: tickets.number,
        title: tickets.title,
        status: tickets.status,
        priority: tickets.priority,
        assignee: { id: user.id, name: user.name },
        updatedAt: tickets.updatedAt,
      })
      .from(tickets)
      .leftJoin(user, eq(user.id, tickets.assigneeId))
      .where(
        and(
          eq(tickets.organizationId, orgId),
          eq(tickets.projectId, project.id),
          eq(tickets.type, "bug"),
          isNull(tickets.deletedAt),
          status ? eq(tickets.status, status) : undefined,
          mine === "true" ? eq(tickets.assigneeId, userId) : undefined,
        ),
      )
      .orderBy(desc(tickets.updatedAt), desc(tickets.number))
      .offset(offset)
      .limit(PAGE_SIZE + 1);
    return c.json({
      tickets: rows
        .slice(0, PAGE_SIZE)
        .map(({ number, ...row }) => ({ key: `${board}-${number}`, ...row })),
      nextOffset: rows.length > PAGE_SIZE ? offset + PAGE_SIZE : null,
    });
  })
  .get("/:key", requireBugWorkflowKey, async (c) => {
    const { db, bugApiKey } = c.var;
    const { ticket, key } = await findBug(db, bugApiKey.orgId, c.req.param("key"));
    return c.json(await bugDetail(db, key, ticket));
  })
  .patch("/:key", requireBugWorkflowKey, async (c) => {
    const {
      db,
      bugApiKey: { orgId, userId },
    } = c.var;
    const input = await parseJson(c, updateBugBody);
    if (hasForeignImage(input.descriptionJson)) {
      throw invalid("Images in descriptions must be uploaded to the ticket.");
    }
    const rawKey = c.req.param("key");
    const detail = await db.transaction(async (tx) => {
      const { ticket, key } = await findBug(tx, orgId, rawKey, true);
      if (ticket.reporterId !== userId && ticket.assigneeId !== userId) {
        throw forbidden("Only the reporter or assignee can update a bug through the API.");
      }
      const changes: Partial<typeof tickets.$inferInsert> = {};
      const entries: ActivityEntry[] = [];
      const log = (field: ActivityEntry["field"], oldValue?: unknown, newValue?: unknown) =>
        entries.push({
          orgId,
          ticketId: ticket.id,
          actorId: userId,
          action: "updated",
          field,
          oldValue,
          newValue,
        });

      if (input.title !== undefined && input.title !== ticket.title) {
        changes.title = input.title;
        log("title", ticket.title, input.title);
      }
      if (input.priority !== undefined && input.priority !== ticket.priority) {
        changes.priority = input.priority;
        log("priority", ticket.priority, input.priority);
      }
      if (input.descriptionJson !== undefined) {
        const descriptionJson = input.descriptionJson
          ? JSON.stringify(input.descriptionJson)
          : null;
        if (descriptionJson !== ticket.descriptionJson) {
          changes.descriptionJson = descriptionJson;
          changes.descriptionText = input.descriptionJson
            ? tiptapToText(input.descriptionJson)
            : null;
          log("description");
        }
      }

      if (entries.length === 0) return bugDetail(tx, key, ticket);
      if (input.baseUpdatedAt !== undefined && input.baseUpdatedAt !== ticket.updatedAt) {
        throw new HttpError(
          409,
          "EDIT_CONFLICT",
          "The bug changed. Read it again before updating.",
        );
      }
      const now = Math.max(Date.now(), ticket.updatedAt + 1);
      const [updated] = await tx
        .update(tickets)
        .set({ ...changes, updatedAt: now })
        .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)))
        .returning();
      if (!updated) throw notFound("Ticket not found.");
      await logActivity(tx, entries, now);
      if (changes.descriptionJson !== undefined) {
        const before = new Set(
          mentionIds(
            ticket.descriptionJson ? (JSON.parse(ticket.descriptionJson) as unknown) : null,
          ),
        );
        const added = await filterMembers(
          tx,
          orgId,
          mentionIds(input.descriptionJson).filter((id) => !before.has(id)),
        );
        if (added.length) {
          await notify({ db: tx, orgId, actorId: userId, ticket }, [
            { type: "mentioned", userIds: added },
          ]);
        }
      }
      return bugDetail(tx, key, updated);
    });
    return c.json(detail);
  })
  .post("/:key/claim", requireBugWorkflowKey, async (c) => {
    const {
      db,
      bugApiKey: { orgId, userId },
    } = c.var;
    const { ticket, key } = await findBug(db, orgId, c.req.param("key"));
    const claimed = await claimBug(db, orgId, ticket.id, userId);
    return c.json(await bugDetail(db, key, claimed));
  })
  .post("/:key/comments", requireBugWorkflowKey, async (c) => {
    const {
      db,
      bugApiKey: { orgId, userId },
    } = c.var;
    const { bodyJson } = await parseJson(c, commentBugBody);
    const { ticket } = await findBug(db, orgId, c.req.param("key"));
    const author = await db.query.user.findFirst({ where: eq(user.id, userId) });
    if (!author) throw notFound("User not found.");
    return c.json(await createComment(db, orgId, ticket, lite(author), bodyJson), 201);
  })
  .post("/:key/review", requireBugWorkflowKey, async (c) => {
    const {
      db,
      bugApiKey: { orgId, userId },
    } = c.var;
    const input = await parseJson(c, reviewBugBody);
    const { ticket, key } = await findBug(db, orgId, c.req.param("key"));
    const reviewed = await moveBugToReview(db, orgId, ticket.id, userId, input.testResult);
    return c.json(await bugDetail(db, key, reviewed));
  })
  .get("/:key/attachments/:id/content", requireBugWorkflowKey, async (c) => {
    const { db, bugApiKey } = c.var;
    const { ticket } = await findBug(db, bugApiKey.orgId, c.req.param("key"));
    const file = await db.query.attachments.findFirst({
      columns: { fileName: true, contentType: true, r2Key: true },
      where: and(attachmentScope(ticket), eq(attachments.id, c.req.param("id"))),
    });
    if (!file) throw notFound("File not found.");
    const url = await signDownload(file.r2Key, {
      contentType: file.contentType,
      contentDisposition: contentDisposition("attachment", file.fileName),
      cacheControl: "private, no-store",
    });
    return c.redirect(url, 302);
  });
