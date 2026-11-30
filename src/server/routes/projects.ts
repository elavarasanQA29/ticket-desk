import { and, asc, eq, isNotNull, isNull } from "drizzle-orm";
import { Hono } from "hono";
import {
  createProjectBodySchema,
  updateProjectBodySchema,
  type Project,
  type ProjectsResponse,
} from "@shared/schemas";
import { projects } from "../db/schema";
import { forbidden, HttpError } from "../lib/errors";
import { getProject } from "../lib/permissions";
import { requireRole, requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";
import { archiveRoutes } from "./archive";
import { boardRoutes } from "./board";
import { projectLabelsRoutes } from "./labels";
import { projectTicketsRoutes } from "./tickets";

const toProject = (p: typeof projects.$inferSelect): Project => ({
  id: p.id,
  key: p.key,
  name: p.name,
  description: p.description,
  createdAt: p.createdAt,
  archivedAt: p.archivedAt,
});

export const projectsRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/", async (c) => {
    // `?archived=1` lists archived projects instead, so admins can restore them.
    const archived = c.req.query("archived") === "1";
    if (archived && c.var.role === "member") throw forbidden("Only admins can do this.");
    const rows = await c.var.db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.organizationId, c.var.orgId),
          archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt),
        ),
      )
      .orderBy(asc(projects.name));
    const body: ProjectsResponse = { projects: rows.map(toProject) };
    return c.json(body);
  })
  .post("/", requireRole("admin"), async (c) => {
    const input = await parseJson(c, createProjectBodySchema);
    const { db, orgId } = c.var;
    const taken = await db.query.projects.findFirst({
      where: and(eq(projects.organizationId, orgId), eq(projects.key, input.key)),
      columns: { id: true },
    });
    if (taken)
      throw new HttpError(409, "PROJECT_KEY_TAKEN", `The key ${input.key} is already used.`);

    const [row] = await db
      .insert(projects)
      .values({
        id: crypto.randomUUID(),
        organizationId: orgId,
        key: input.key,
        name: input.name,
        description: input.description || null,
        createdBy: c.var.user.id,
        createdAt: Date.now(),
      })
      .returning();
    if (!row) throw new HttpError(500, "INTERNAL", "Could not create the project.");
    return c.json(toProject(row), 201);
  })
  .patch("/:projectId", requireRole("admin"), async (c) => {
    const input = await parseJson(c, updateProjectBodySchema);
    const { db, orgId } = c.var;
    const project = await getProject(db, orgId, c.req.param("projectId"));
    const [row] = await db
      .update(projects)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.description !== undefined && { description: input.description || null }),
        ...(input.archived !== undefined && {
          archivedAt: input.archived ? (project.archivedAt ?? Date.now()) : null,
        }),
      })
      .where(and(eq(projects.id, project.id), eq(projects.organizationId, orgId)))
      .returning();
    if (!row) throw new HttpError(500, "INTERNAL", "Could not update the project.");
    return c.json(toProject(row));
  })
  .route("/:projectId/board", boardRoutes)
  .route("/:projectId/archive", archiveRoutes)
  .route("/:projectId/tickets", projectTicketsRoutes)
  .route("/:projectId/labels", projectLabelsRoutes);
