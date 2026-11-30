import { createTicket, expect, test } from "../support/fixtures";

test("a member's default applies only to their untyped top-level tickets", async ({ createWorld, anon }) => {
  const { member, admin, projectId } = await createWorld();
  const data = { defaultTicketType: "bug" };
  expect((await anon.patch("/api/me", { data })).status()).toBe(401);
  expect((await member.api.patch("/api/me", { data })).status()).toBe(200);
  expect((await member.api.patch("/api/me", { data: { defaultTicketType: "subtask" } })).status()).toBe(400);
  const parent = await createTicket(member, projectId);
  expect(parent.type).toBe("bug");
  expect((await createTicket(admin, projectId)).type).toBe("task");
  expect((await createTicket(member, projectId, { type: "story" })).type).toBe("story");
  expect((await createTicket(member, projectId, { parentId: parent.id })).type).toBe("subtask");
});
