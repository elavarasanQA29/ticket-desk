import { and, asc, eq, inArray, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import { roleSchema, setMemberPasswordBodySchema, type MembersResponse } from "@shared/schemas";
import type { Db } from "../db/client";
import { member, tickets, user } from "../db/schema";
import { logActivity } from "../lib/activity";
import { forbidden, HttpError, notFound } from "../lib/errors";
import { requireRole, requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

export const membersRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/", async (c) => {
    const rows = await c.var.db
      .select({
        memberId: member.id,
        role: member.role,
        joinedAt: member.createdAt,
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
      })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(eq(member.organizationId, c.var.orgId))
      .orderBy(asc(user.name));

    const body: MembersResponse = {
      members: rows.map((r) => ({
        id: r.id,
        name: r.name,
        email: r.email,
        image: r.image,
        memberId: r.memberId,
        role: roleSchema.catch("member").parse(r.role),
        joinedAt: r.joinedAt.getTime(),
      })),
    };
    return c.json(body);
  })
  .delete("/:userId", requireRole("admin"), async (c) => {
    const target = await findMemberInOrg(c.var.db, c.var.orgId, c.req.param("userId"));
    if (target.userId === c.var.user.id) {
      throw new HttpError(400, "CANNOT_REMOVE_SELF", "You can't remove yourself.");
    }
    if (target.role === "owner") throw forbidden("The owner can't be removed.");

    await c.var.auth.api.removeMember({
      headers: c.req.raw.headers,
      body: { memberIdOrEmail: target.id, organizationId: c.var.orgId },
    });
    await unassignOpenTickets(c.var.db, c.var.orgId, target.userId, c.var.user.id);
    return c.json({ ok: true as const });
  })
  .post("/:userId/password", requireRole("admin"), async (c) => {
    const { password } = await parseJson(c, setMemberPasswordBodySchema);
    const target = await findMemberInOrg(c.var.db, c.var.orgId, c.req.param("userId"));
    if (target.userId === c.var.user.id) {
      throw new HttpError(400, "CANNOT_RESET_SELF", "You can't set your own password here.");
    }
    if (target.role === "owner" && c.var.role !== "owner") {
      throw forbidden("Only the owner can change the owner's password.");
    }

    const ctx = await c.var.auth.$context;
    const hash = await ctx.password.hash(password);
    const credential = await ctx.internalAdapter.findCredentialAccount(target.userId);
    if (credential) {
      await ctx.internalAdapter.updatePassword(target.userId, hash);
    } else {
      await ctx.internalAdapter.linkAccount({
        userId: target.userId,
        providerId: "credential",
        accountId: target.userId,
        password: hash,
      });
    }
    // A temporary password should end every existing session of that user.
    await ctx.internalAdapter.deleteUserSessions(target.userId);
    return c.json({ ok: true as const });
  });

/** Clear a removed member from their not-done tickets in the org, logged as the admin's change. */
async function unassignOpenTickets(db: Db, orgId: string, userId: string, actorId: string) {
  const assigned = await db
    .select({ id: tickets.id })
    .from(tickets)
    .where(
      and(
        eq(tickets.organizationId, orgId),
        eq(tickets.assigneeId, userId),
        ne(tickets.status, "done"),
        isNull(tickets.deletedAt),
      ),
    );
  if (assigned.length === 0) return;

  const now = Date.now();
  const ids = assigned.map((t) => t.id);
  await db.transaction(async (tx) => {
    await tx
      .update(tickets)
      .set({ assigneeId: null, assignedById: null, assignedAt: null, updatedAt: now })
      .where(and(eq(tickets.organizationId, orgId), inArray(tickets.id, ids)));
    await logActivity(
      tx,
      ids.map((ticketId) => ({
        orgId,
        ticketId,
        actorId,
        action: "updated" as const,
        field: "assignee" as const,
        oldValue: userId,
        newValue: null,
      })),
      now,
    );
  });
}

async function findMemberInOrg(db: AppEnv["Variables"]["db"], orgId: string, userId: string) {
  const row = await db.query.member.findFirst({
    where: and(eq(member.organizationId, orgId), eq(member.userId, userId)),
  });
  if (!row) throw notFound("Member not found.");
  return row;
}
