import { and, asc, eq } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { roleSchema, type Role } from "@shared/schemas";
import { member } from "../db/schema";
import type { AppEnv } from "../types";
import { forbidden, unauthenticated } from "./errors";

/**
 * Loads the session, user, active organization and member role into `c.var`.
 * No session → 401 UNAUTHENTICATED. Not a member of the organization → 403 FORBIDDEN.
 */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const result = await c.var.auth.api.getSession({ headers: c.req.raw.headers });
  if (!result) throw unauthenticated();

  const { session, user } = result;
  const db = c.var.db;
  const activeOrgId = session.activeOrganizationId;

  const membership = activeOrgId
    ? await db.query.member.findFirst({
        where: and(eq(member.userId, user.id), eq(member.organizationId, activeOrgId)),
      })
    : // Sessions created before the user joined an organization have no active org yet.
      await db.query.member.findFirst({
        where: eq(member.userId, user.id),
        orderBy: asc(member.createdAt),
      });
  if (!membership) throw forbidden("You're not a member of this workspace.");

  const role = roleSchema.safeParse(membership.role);
  if (!role.success) throw forbidden("Your role in this workspace is not recognised.");

  c.set("user", user);
  c.set("session", session);
  c.set("orgId", membership.organizationId);
  c.set("role", role.data);
  c.set("memberId", membership.id);
  await next();
});

const RANK: Record<Role, number> = { member: 0, admin: 1, owner: 2 };

/** Allow only members with at least `minimum` role. Owner passes every check. Use after requireSession. */
export function requireRole(minimum: Exclude<Role, "member">) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (RANK[c.var.role] < RANK[minimum]) throw forbidden("Only admins can do this.");
    await next();
  });
}
