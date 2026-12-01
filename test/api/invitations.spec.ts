import { eq } from "drizzle-orm";
import { invitation, invitationPasswordAttempts } from "../../src/server/db/schema";
import { createOrg, db, expect, PASSWORD, test } from "../support/fixtures";

test("shares the invite password limit across links and accepts after the cooldown", async ({
  anon,
  createUser,
}) => {
  const invitee = await createUser(await createOrg(), "member");
  const inviter = await createUser(await createOrg(), "owner");
  const secondInviter = await createUser(await createOrg(), "owner");
  const firstId = crypto.randomUUID();
  const secondId = crypto.randomUUID();
  const invite = {
    email: invitee.email,
    role: "member",
    expiresAt: new Date(Date.now() + 600_000),
  };
  await db.insert(invitation).values([
    { ...invite, id: firstId, organizationId: inviter.orgId, inviterId: inviter.id },
    { ...invite, id: secondId, organizationId: secondInviter.orgId, inviterId: secondInviter.id },
  ]);
  await db.insert(invitationPasswordAttempts).values({
    userId: invitee.id,
    windowExpiresAt: Date.now() + 300_000,
    attemptCount: 4,
  });

  const lastAttempt = await anon.post(`/api/invitations/${firstId}/accept`, {
    data: { password: "wrong-test-password" },
  });
  expect(lastAttempt.status()).toBe(401);

  const blocked = await anon.post(`/api/invitations/${secondId}/accept`, {
    data: { password: PASSWORD },
  });
  expect(blocked.status()).toBe(429);
  expect(await blocked.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  expect(Number(blocked.headers()["retry-after"])).toBeGreaterThan(0);
  expect(Number(blocked.headers()["retry-after"])).toBeLessThanOrEqual(300);

  await db
    .update(invitationPasswordAttempts)
    .set({ windowExpiresAt: Date.now() - 1 })
    .where(eq(invitationPasswordAttempts.userId, invitee.id));

  const accepted = await anon.post(`/api/invitations/${secondId}/accept`, {
    data: { password: PASSWORD },
  });
  expect(accepted.status()).toBe(200);
  const attempts = await db.query.invitationPasswordAttempts.findFirst({
    where: eq(invitationPasswordAttempts.userId, invitee.id),
  });
  expect(attempts?.attemptCount).toBe(1);
});
