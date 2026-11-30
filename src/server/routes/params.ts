import type { Context } from "hono";
import { notFound } from "../lib/errors";

/** `:projectId` from the parent mount path (/api/projects/:projectId/...). */
export function projectIdParam(c: Context): string {
  const id = c.req.param("projectId");
  if (!id) throw notFound("Project not found.");
  return id;
}
