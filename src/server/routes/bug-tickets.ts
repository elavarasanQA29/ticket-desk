import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { createBugBodySchema, tiptapDocSchema } from "@shared/schemas";
import { labels, member, projects, user } from "../db/schema";
import { env } from "../env";
import { activeUser, authenticateApiKey } from "../lib/api-keys";
import { buildBugDescription } from "../lib/bug-description";
import { createTicket } from "../lib/create-ticket";
import { errorJson, notFound, validationError } from "../lib/errors";
import { invalid } from "../lib/permissions";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

/**
 * POST /api/v1/tickets — AI tools log a Bug with an API key.
 * Authenticated by the bearer key, not a session.
 */
export const bugTicketRoutes = new Hono<AppEnv>().post("/", async (c) => {
  const { db } = c.var;
  const apiKey = await authenticateApiKey(db, c.req.header("Authorization"));
  if ("retryAfter" in apiKey) {
    c.header("Retry-After", String(apiKey.retryAfter));
    return errorJson(c, 429, "RATE_LIMITED", "Too many requests.");
  }
  const { orgId, userId } = apiKey;
  const input = await parseJson(c, createBugBodySchema);
  const description = tiptapDocSchema.safeParse(buildBugDescription(input));
  if (!description.success) throw validationError(description.error);

  const project = await db.query.projects.findFirst({
    columns: { id: true, key: true },
    where: and(
      eq(projects.organizationId, orgId),
      eq(projects.key, input.board),
      isNull(projects.archivedAt),
    ),
  });
  if (!project) throw notFound("Project not found.");

  let assigneeId: string | null = null;
  if (input.assignee_email) {
    const [assignee] = await db
      .select({ id: member.userId })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(
        and(
          eq(member.organizationId, orgId),
          sql`lower(${user.email}) = ${input.assignee_email}`,
          activeUser(Date.now()),
        ),
      )
      .limit(1);
    if (!assignee) throw notFound(`No active member with email ${input.assignee_email}.`);
    assigneeId = assignee.id;
  }

  const names = [...new Set(input.labels)];
  const projectLabels = names.length
    ? await db
        .select({ id: labels.id, name: labels.name })
        .from(labels)
        .where(
          and(
            eq(labels.organizationId, orgId),
            eq(labels.projectId, project.id),
            inArray(labels.name, names),
          ),
        )
    : [];
  const foundNames = new Set(projectLabels.map((label) => label.name));
  const unknown = names.filter((label) => !foundNames.has(label));
  if (unknown.length) throw invalid(`Unknown project labels: ${unknown.join(", ")}.`);

  const { id, number } = await createTicket(
    db,
    { orgId, projectId: project.id, actorId: userId },
    {
      type: "bug",
      title: input.title,
      priority: input.priority,
      assigneeId,
      descriptionJson: description.data,
      labelIds: projectLabels.map((label) => label.id),
    },
    { apiKey: { id: apiKey.id, name: apiKey.name } },
  );
  const key = `${project.key}-${number}`;
  return c.json({ id, key, url: new URL(`/p/${project.key}/t/${key}`, env().APP_URL).href }, 201);
});
