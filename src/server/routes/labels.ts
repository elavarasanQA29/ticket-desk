import { and, asc, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import {
  createLabelBodySchema,
  updateLabelBodySchema,
  type LabelDto,
  type LabelsResponse,
} from "@shared/schemas";
import type { Db } from "../db/client";
import { labels, ticketLabels, tickets } from "../db/schema";
import { logActivity, type ActivityEntry } from "../lib/activity";
import { HttpError, notFound } from "../lib/errors";
import { getProject } from "../lib/permissions";
import { requireRole, requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";
import { projectIdParam } from "./params";

const toLabel = (l: typeof labels.$inferSelect): LabelDto => ({
  id: l.id,
  name: l.name,
  color: l.color,
});

const nameTaken = (name: string) =>
  new HttpError(409, "LABEL_EXISTS", `A label called "${name}" already exists in this project.`);

async function findSameName(db: Db, projectId: string, name: string, exceptId?: string) {
  const rows = await db
    .select({ id: labels.id, name: labels.name })
    .from(labels)
    .where(eq(labels.projectId, projectId));
  return rows.find((l) => l.id !== exceptId && l.name.toLowerCase() === name.toLowerCase());
}

async function getLabel(db: Db, orgId: string, id: string) {
  const label = await db.query.labels.findFirst({
    where: and(eq(labels.id, id), eq(labels.organizationId, orgId)),
  });
  if (!label) throw notFound("Label not found.");
  return label;
}

/** Mounted at /api/projects/:projectId/labels (session checked by the parent router). */
export const projectLabelsRoutes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const { db, orgId } = c.var;
    const project = await getProject(db, orgId, projectIdParam(c));
    const rows = await db
      .select()
      .from(labels)
      .where(and(eq(labels.organizationId, orgId), eq(labels.projectId, project.id)))
      .orderBy(asc(labels.name));
    const body: LabelsResponse = { labels: rows.map(toLabel) };
    return c.json(body);
  })
  .post("/", requireRole("admin"), async (c) => {
    const input = await parseJson(c, createLabelBodySchema);
    const { db, orgId } = c.var;
    const project = await getProject(db, orgId, projectIdParam(c));
    if (await findSameName(db, project.id, input.name)) throw nameTaken(input.name);
    const [row] = await db
      .insert(labels)
      .values({
        id: crypto.randomUUID(),
        organizationId: orgId,
        projectId: project.id,
        name: input.name,
        color: input.color,
        createdAt: Date.now(),
      })
      .returning();
    if (!row) throw new HttpError(500, "INTERNAL", "Could not create the label.");
    return c.json(toLabel(row), 201);
  });

export const labelsRoutes = new Hono<AppEnv>()
  .use(requireSession, requireRole("admin"))
  .patch("/:id", async (c) => {
    const input = await parseJson(c, updateLabelBodySchema);
    const { db, orgId } = c.var;
    const label = await getLabel(db, orgId, c.req.param("id"));
    if (
      input.name !== undefined &&
      (await findSameName(db, label.projectId, input.name, label.id))
    ) {
      throw nameTaken(input.name);
    }
    const [row] = await db
      .update(labels)
      .set({
        ...(input.name !== undefined && { name: input.name }),
        ...(input.color !== undefined && { color: input.color }),
      })
      .where(and(eq(labels.id, label.id), eq(labels.organizationId, orgId)))
      .returning();
    if (!row) throw new HttpError(500, "INTERNAL", "Could not update the label.");
    return c.json(toLabel(row));
  })
  .delete("/:id", async (c) => {
    const { db, orgId, user } = c.var;
    const label = await getLabel(db, orgId, c.req.param("id"));

    // Removing a label changes every ticket that had it: one `labels` history row per ticket.
    const affected = await db
      .select({ ticketId: ticketLabels.ticketId })
      .from(ticketLabels)
      .innerJoin(tickets, eq(tickets.id, ticketLabels.ticketId))
      .where(and(eq(ticketLabels.labelId, label.id), eq(tickets.organizationId, orgId)));
    const ticketIds = affected.map((a) => a.ticketId);

    const entries: ActivityEntry[] = [];
    const now = Date.now();
    const rows =
      ticketIds.length === 0
        ? []
        : await db
            .select({ ticketId: ticketLabels.ticketId, labelId: ticketLabels.labelId })
            .from(ticketLabels)
            .where(inArray(ticketLabels.ticketId, ticketIds));
    for (const ticketId of ticketIds) {
      const before = rows
        .filter((r) => r.ticketId === ticketId)
        .map((r) => r.labelId)
        .sort();
      entries.push({
        orgId,
        ticketId,
        actorId: user.id,
        action: "updated",
        field: "labels",
        oldValue: before,
        newValue: before.filter((id) => id !== label.id),
      });
    }

    await db.transaction(async (tx) => {
      await tx.delete(ticketLabels).where(eq(ticketLabels.labelId, label.id));
      await tx.delete(labels).where(and(eq(labels.id, label.id), eq(labels.organizationId, orgId)));
      if (ticketIds.length > 0) {
        await tx
          .update(tickets)
          .set({ updatedAt: now })
          .where(and(eq(tickets.organizationId, orgId), inArray(tickets.id, ticketIds)));
      }
      await logActivity(tx, entries, now);
    });
    return c.json({ ok: true as const });
  });
