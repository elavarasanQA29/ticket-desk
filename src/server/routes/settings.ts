import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  DEFAULT_STATUS_NAMES,
  TICKET_STATUSES,
  updateStatusNamesBodySchema,
  type StatusNames,
  type StatusNamesResponse,
} from "@shared/schemas";
import type { Executor } from "../db/client";
import { statusNames } from "../db/schema";
import { requireRole, requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

/** The organization's column headings, with defaults for the ones never renamed. */
export async function loadStatusNames(db: Executor, orgId: string): Promise<StatusNames> {
  const rows = await db
    .select({ status: statusNames.status, name: statusNames.name })
    .from(statusNames)
    .where(eq(statusNames.organizationId, orgId));
  const names: StatusNames = { ...DEFAULT_STATUS_NAMES };
  for (const row of rows) names[row.status] = row.name;
  return names;
}

/** Organization-wide settings. Admins and the owner only. */
export const settingsRoutes = new Hono<AppEnv>()
  .use(requireSession, requireRole("admin"))
  .patch("/status-names", async (c) => {
    const input = await parseJson(c, updateStatusNamesBodySchema);
    const { db, orgId, user } = c.var;
    const now = Date.now();
    // One statement for all four rows, so it is all-or-nothing on its own.
    await db
      .insert(statusNames)
      .values(
        TICKET_STATUSES.map((status) => ({
          organizationId: orgId,
          status,
          name: input.statusNames[status],
          updatedBy: user.id,
          updatedAt: now,
        })),
      )
      .onConflictDoUpdate({
        target: [statusNames.organizationId, statusNames.status],
        set: {
          name: sql`excluded.name`,
          updatedBy: sql`excluded.updated_by`,
          updatedAt: sql`excluded.updated_at`,
        },
      });
    const body: StatusNamesResponse = { statusNames: await loadStatusNames(db, orgId) };
    return c.json(body);
  });
