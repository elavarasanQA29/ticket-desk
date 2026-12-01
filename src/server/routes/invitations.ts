import { and, eq, gt, lt, lte, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import {
  acceptInvitationBodySchema,
  assignableRoleSchema,
  type InvitationPreview,
} from "@shared/schemas";
import { invitation, invitationPasswordAttempts, member, organization, user } from "../db/schema";
import type { Db } from "../db/client";
import { HttpError, notFound } from "../lib/errors";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

const INVALID_INVITE = "This invite link is invalid or has expired. Ask your admin for a new one.";
const PASSWORD_ATTEMPT_LIMIT = 5;
const PASSWORD_WINDOW_MS = 5 * 60_000;

async function reservePasswordAttempt(db: Db, userId: string) {
  const now = Date.now();
  const windowExpiresAt = now + PASSWORD_WINDOW_MS;
  const attempts = invitationPasswordAttempts;
  const expired = lte(attempts.windowExpiresAt, now);
  // A single statement enforces the limit even with multiple links or server processes.
  const [reserved] = await db
    .insert(attempts)
    .values({ userId, windowExpiresAt, attemptCount: 1 })
    .onConflictDoUpdate({
      target: attempts.userId,
      set: {
        windowExpiresAt: sql`case when ${expired} then ${windowExpiresAt}::bigint else ${attempts.windowExpiresAt} end`,
        attemptCount: sql`case when ${expired} then 1 else ${attempts.attemptCount} + 1 end`,
      },
      setWhere: or(expired, lt(attempts.attemptCount, PASSWORD_ATTEMPT_LIMIT)),
    })
    .returning({ userId: attempts.userId });
  if (reserved) return null;

  const current = await db.query.invitationPasswordAttempts.findFirst({
    where: eq(attempts.userId, userId),
    columns: { windowExpiresAt: true },
  });
  return Math.max(1, Math.ceil(((current?.windowExpiresAt ?? now) - Date.now()) / 1000));
}

/**
 * Public invite endpoints (no session). Better Auth's own acceptInvitation needs an existing,
 * logged-in account, but public sign-up is disabled, so accepting an invite here creates the
 * account (or verifies the existing one), adds the membership and logs the person in.
 * The invitation id is a bearer secret. An existing account must also verify its password.
 */
export const invitationsRoutes = new Hono<AppEnv>()
  .get("/:id", async (c) => {
    const invite = await findPendingInvite(c.var.db, c.req.param("id"));
    const existing = await c.var.db.query.user.findFirst({
      where: eq(user.email, invite.email),
      columns: { id: true },
    });
    const body: InvitationPreview = {
      id: invite.id,
      email: invite.email,
      role: invite.role,
      organizationName: invite.organizationName,
      inviterName: invite.inviterName,
      expiresAt: invite.expiresAt.getTime(),
      existingAccount: existing !== undefined,
    };
    return c.json(body);
  })
  .post("/:id/accept", async (c) => {
    const input = await parseJson(c, acceptInvitationBodySchema);
    const { db, auth } = c.var;
    const invite = await findPendingInvite(db, c.req.param("id"));

    // Claim the invite first so two parallel accepts can't both succeed.
    const claimed = await db
      .update(invitation)
      .set({ status: "accepted" })
      .where(
        and(
          eq(invitation.id, invite.id),
          eq(invitation.status, "pending"),
          gt(invitation.expiresAt, new Date()),
        ),
      )
      .returning({ id: invitation.id });
    if (claimed.length === 0) throw notFound(INVALID_INVITE);

    try {
      const ctx = await auth.$context;
      const existing = await ctx.internalAdapter.findUserByEmail(invite.email, {
        includeAccounts: true,
      });

      let userId: string;
      if (existing) {
        const retryAfter = await reservePasswordAttempt(db, existing.user.id);
        if (retryAfter !== null) {
          c.header("Retry-After", String(retryAfter));
          throw new HttpError(
            429,
            "RATE_LIMITED",
            `Too many attempts. Try again in ${retryAfter} seconds.`,
          );
        }
        const credential = existing.accounts.find((a) => a.providerId === "credential");
        const valid =
          credential?.password != null &&
          (await ctx.password.verify({ hash: credential.password, password: input.password }));
        if (!valid) {
          throw new HttpError(
            401,
            "INVALID_CREDENTIALS",
            "This email already has an account. Enter its current password.",
          );
        }
        userId = existing.user.id;
        const alreadyMember = await db.query.member.findFirst({
          where: and(eq(member.userId, userId), eq(member.organizationId, invite.organizationId)),
          columns: { id: true },
        });
        if (alreadyMember) {
          throw new HttpError(409, "ALREADY_MEMBER", "You're already a member. Just log in.");
        }
      } else {
        if (!input.name) throw new HttpError(400, "VALIDATION", "Enter your name.");
        const hash = await ctx.password.hash(input.password);
        const created = await ctx.internalAdapter.createUser(
          { email: invite.email, name: input.name },
          { method: "email-password" },
        );
        await ctx.internalAdapter.linkAccount({
          userId: created.id,
          providerId: "credential",
          accountId: created.id,
          password: hash,
        });
        userId = created.id;
      }

      await auth.api.addMember({
        body: { userId, role: invite.role, organizationId: invite.organizationId },
      });
    } catch (err) {
      // Give the invite back so the person can retry (wrong password, transient error).
      await db.update(invitation).set({ status: "pending" }).where(eq(invitation.id, invite.id));
      throw err;
    }

    // Log the person in. Better Auth sets the session cookie on its response; pass it on.
    const signIn = await auth.api.signInEmail({
      body: { email: invite.email, password: input.password },
      headers: c.req.raw.headers,
      asResponse: true,
    });
    if (!signIn.ok) {
      throw new HttpError(500, "SIGN_IN_FAILED", "Your account is ready. Please log in.");
    }
    for (const cookie of signIn.headers.getSetCookie()) {
      c.header("Set-Cookie", cookie, { append: true });
    }
    return c.json({ ok: true as const });
  });

async function findPendingInvite(db: Db, id: string) {
  const [row] = await db
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      organizationId: invitation.organizationId,
      expiresAt: invitation.expiresAt,
      organizationName: organization.name,
      inviterName: user.name,
    })
    .from(invitation)
    .innerJoin(organization, eq(organization.id, invitation.organizationId))
    .innerJoin(user, eq(user.id, invitation.inviterId))
    .where(
      and(
        eq(invitation.id, id),
        eq(invitation.status, "pending"),
        gt(invitation.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!row) throw notFound(INVALID_INVITE);
  const role = assignableRoleSchema.safeParse(row.role);
  if (!role.success) throw notFound(INVALID_INVITE);
  return { ...row, role: role.data };
}
