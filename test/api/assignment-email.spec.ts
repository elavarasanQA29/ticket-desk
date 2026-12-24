import { createApiKeyResponseSchema, type TicketDetail } from "@shared/schemas";
import { createLabel, createOrg, createTicket, expect, json, test } from "../support/fixtures";
import { mailsTo } from "../support/mail";

test("creating an assigned ticket emails the assignee its details", async ({ createWorld }) => {
  const w = await createWorld();
  const labelId = await createLabel(w.orgId, w.projectId);
  const t = await createTicket(w.owner, w.projectId, {
    title: "Export <statements>",
    type: "bug",
    priority: "high",
    dueDate: "2026-12-31",
    labelIds: [labelId],
    assigneeId: w.member.id,
    descriptionJson: {
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "The PDF is empty." }] }],
    },
  });

  const mails = await mailsTo(w.member);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({
    authorization: "Zoho-enczapikey test-key",
    body: {
      from: { address: "noreply@example.com", name: "Ticket Desk - owner" },
      to: [{ email_address: { address: w.member.email, name: "member" } }],
      subject: `[${t.key}] Export <statements>`,
    },
  });
  const { htmlbody, textbody } = mails[0]?.body ?? {};
  expect(htmlbody).toContain("Export &lt;statements&gt;");
  for (const line of [
    "Type: Bug",
    "Status: To Do",
    "Priority: High",
    "Due date: 31 Dec 2026",
    "Labels: backend",
    "Reporter: owner",
    "The PDF is empty.",
  ])
    expect(textbody).toContain(line);
  expect(textbody).toContain(`/p/WEB/t/${t.key}`);
});

test("reassigning emails only the new assignee, in the name of whoever reassigned it", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, { assigneeId: w.member.id });
  const res = await w.member.api.patch(`/api/tickets/${t.id}`, {
    data: { assigneeId: w.admin.id },
  });
  expect(res.status()).toBe(200);

  const mails = await mailsTo(w.admin);
  expect(mails.map((m) => m.body.from.name)).toEqual(["Ticket Desk - member"]);
  expect(await mailsTo(w.member)).toHaveLength(1);
  expect(await mailsTo(w.owner)).toHaveLength(0);
});

test("sends nothing for other edits, the same assignee, unassigning or assigning yourself", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, { assigneeId: w.member.id });
  const patch = async (data: Record<string, unknown>) => {
    expect((await w.owner.api.patch(`/api/tickets/${t.id}`, { data })).status()).toBe(200);
  };
  await patch({ priority: "low" });
  await patch({ assigneeId: w.member.id });
  await patch({ assigneeId: null });
  expect(await mailsTo(w.member)).toHaveLength(1);

  await patch({ assigneeId: w.owner.id });
  await createTicket(w.owner, w.projectId, { assigneeId: w.owner.id });
  expect(await mailsTo(w.owner)).toHaveLength(0);
});

test("a bug logged through the API emails its assignee", async ({ createWorld, anon }) => {
  const w = await createWorld();
  const created = await w.owner.api.post("/api/api-keys", { data: { name: "Logger" } });
  const { key } = createApiKeyResponseSchema.parse(await created.json());
  const res = await anon.post("/api/v1/tickets", {
    headers: { Authorization: `Bearer ${key}` },
    data: { title: "Login is broken", assignee_email: w.member.email },
  });
  expect(res.status()).toBe(201);
  const mails = await mailsTo(w.member);
  expect(mails.map((m) => m.body.from.name)).toEqual(["Ticket Desk - owner"]);
});

test("a refused assignment emails nobody", async ({ createWorld, createUser }) => {
  const w = await createWorld();
  const outsider = await createUser(await createOrg("Other"), "member");
  const t = await createTicket(w.owner, w.projectId);
  const toOutsider = await w.owner.api.patch(`/api/tickets/${t.id}`, {
    data: { assigneeId: outsider.id },
  });
  expect(toOutsider.ok()).toBe(false);
  const byOutsider = await outsider.api.patch(`/api/tickets/${t.id}`, {
    data: { assigneeId: w.member.id },
  });
  expect(byOutsider.status()).toBe(404);
  expect(await mailsTo(outsider)).toHaveLength(0);
  expect(await mailsTo(w.member)).toHaveLength(0);
});

test("the ticket is still saved when Zoho refuses the email", async ({ createWorld }) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, {
    title: "[zoho-down] created",
    assigneeId: w.member.id,
  });
  expect(t.assignee?.id).toBe(w.member.id);
  const res = await w.owner.api.patch(`/api/tickets/${t.id}`, { data: { assigneeId: w.admin.id } });
  expect(res.status()).toBe(200);
  expect((await json<TicketDetail>(res)).assignee?.id).toBe(w.admin.id);
  expect(await mailsTo(w.member)).toHaveLength(1);
  expect(await mailsTo(w.admin)).toHaveLength(1);
});
