import type { APIRequestContext } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import {
  createApiKeyResponseSchema,
  createBugResponseSchema,
  type ActivityResponse,
  type CommentDto,
  type CommentsResponse,
  type NotificationsResponse,
} from "@shared/schemas";
import {
  apiKeys,
  attachments,
  comments,
  member,
  projects,
  tickets,
  user,
} from "../../src/server/db/schema";
import { createProject, createTicket, db, expect, json, test } from "../support/fixtures";

const ticketPath = "/api/v1/tickets";
const keyPath = "/api/api-keys";
const bearer = (key: string) => ({ Authorization: `Bearer ${key}` });

async function makeKey(api: APIRequestContext, bugWorkflow?: boolean) {
  const response = await api.post(keyPath, { data: { name: "Automation", bugWorkflow } });
  expect(response.status()).toBe(201);
  return createApiKeyResponseSchema.parse(await response.json());
}

test("workflow access is opt-in for any active member of the organization", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  expect((await anon.get(ticketPath)).status()).toBe(401);
  expect((await w.owner.api.get(ticketPath)).status()).toBe(401);
  const memberKey = await makeKey(w.member.api, true);
  const memberHeaders = bearer(memberKey.key);
  expect(memberKey.apiKey.bugWorkflow).toBe(true);
  expect((await anon.get(ticketPath, { headers: memberHeaders })).status()).toBe(200);

  const { key: ordinary } = await makeKey(w.admin.api);
  const bug = await createTicket(w.owner, w.projectId, { type: "bug" });
  const bugPath = `${ticketPath}/${bug.key}`;
  const loggingOnly = { headers: bearer(ordinary) };
  expect((await anon.get(ticketPath, loggingOnly)).status()).toBe(403);
  expect((await anon.get(bugPath, loggingOnly)).status()).toBe(403);
  expect((await anon.patch(bugPath, { ...loggingOnly, data: { title: "No" } })).status()).toBe(403);
  expect((await anon.post(`${bugPath}/claim`, loggingOnly)).status()).toBe(403);
  const denied = await anon.post(`${bugPath}/comments`, {
    ...loggingOnly,
    data: { bodyJson: { type: "doc", content: [{ type: "paragraph" }] } },
  });
  expect(denied.status()).toBe(403);
  expect(await denied.json()).toEqual({
    error: { code: "FORBIDDEN", message: "A bug workflow key is required." },
  });
  expect(
    (
      await anon.post(`${bugPath}/review`, {
        ...loggingOnly,
        data: { testsPassed: true, testResult: "npm test passed" },
      })
    ).status(),
  ).toBe(403);
  expect(
    (
      await anon.post(ticketPath, { headers: bearer(ordinary), data: { title: "Still works" } })
    ).status(),
  ).toBe(201);

  const { key, apiKey } = await makeKey(w.admin.api, true);
  const headers = bearer(key);
  expect(apiKey.bugWorkflow).toBe(true);
  expect((await anon.get(ticketPath, { headers })).status()).toBe(200);
  await db
    .update(apiKeys)
    .set({ rateWindowStartedAt: Date.now(), rateRequestCount: 30 })
    .where(eq(apiKeys.id, apiKey.id));
  const limited = await anon.get(ticketPath, { headers });
  expect(limited.status()).toBe(429);
  expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
  await db
    .update(apiKeys)
    .set({ rateWindowStartedAt: null, rateRequestCount: 0 })
    .where(eq(apiKeys.id, apiKey.id));

  await db.update(user).set({ banned: true }).where(eq(user.id, w.admin.id));
  expect((await anon.get(ticketPath, { headers })).status()).toBe(401);
  await db.update(user).set({ banned: false }).where(eq(user.id, w.admin.id));
  expect((await w.owner.api.delete(`${keyPath}/${apiKey.id}`)).status()).toBe(200);
  expect((await anon.get(ticketPath, { headers })).status()).toBe(401);

  await db
    .delete(member)
    .where(and(eq(member.organizationId, w.orgId), eq(member.userId, w.member.id)));
  expect((await anon.get(ticketPath, { headers: memberHeaders })).status()).toBe(401);
  expect(
    (
      await anon.post(ticketPath, { headers: memberHeaders, data: { title: "After removal" } })
    ).status(),
  ).toBe(401);
});

test("lists, reads and updates active bugs within the key's workspace", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const other = await createWorld("Other workspace");
  const { key } = await makeKey(w.owner.api, true);
  const headers = bearer(key);
  const created = await anon.post(ticketPath, {
    headers,
    data: { title: "Login fails", description: "Original report", assignee_email: w.owner.email },
  });
  expect(created.status()).toBe(201);
  const bug = createBugResponseSchema.parse(await created.json());
  const task = await createTicket(w.owner, w.projectId, { type: "task" });
  const teammate = await createTicket(w.member, w.projectId, {
    type: "bug",
    assigneeId: w.member.id,
  });
  const deleted = await createTicket(w.owner, w.projectId, { type: "bug" });
  expect((await w.owner.api.delete(`/api/tickets/${deleted.id}`)).status()).toBe(200);
  const archiveId = await createProject(w.orgId, w.owner.id, "ARCH");
  const archived = await createTicket(w.owner, archiveId, { type: "bug" });
  await db.update(projects).set({ archivedAt: Date.now() }).where(eq(projects.id, archiveId));
  const foreignId = await createProject(other.orgId, other.owner.id, "OTHER");
  const foreign = await createTicket(other.owner, foreignId, { type: "bug" });

  const projectsResponse = await anon.get("/api/v1/projects", { headers });
  expect(projectsResponse.status()).toBe(200);
  expect(await projectsResponse.json()).toMatchObject({ projects: [{ key: "WEB" }] });
  const list = await anon.get(`${ticketPath}?board=web&status=todo&mine=true`, { headers });
  expect(list.status()).toBe(200);
  expect(await list.json()).toMatchObject({ tickets: [{ key: bug.key }], nextOffset: null });
  expect(await (await anon.get(`${ticketPath}?offset=2`, { headers })).json()).toEqual({
    tickets: [],
    nextOffset: null,
  });
  expect((await anon.get(`${ticketPath}?board=OTHER`, { headers })).status()).toBe(404);
  expect((await anon.get(`${ticketPath}?offset=-1`, { headers })).status()).toBe(400);
  for (const unavailable of [task, deleted, archived, foreign]) {
    expect((await anon.get(`${ticketPath}/${unavailable.key}`, { headers })).status()).toBe(404);
    expect(
      (
        await anon.patch(`${ticketPath}/${unavailable.key}`, {
          headers,
          data: { title: "Forbidden edit" },
        })
      ).status(),
    ).toBe(404);
  }
  expect(
    (
      await anon.patch(`${ticketPath}/${teammate.key}`, {
        headers,
        data: { title: "Forbidden edit" },
      })
    ).status(),
  ).toBe(403);

  const path = `${ticketPath}/${bug.key.toLowerCase()}`;
  const read = await anon.get(path, { headers });
  expect(read.status()).toBe(200);
  const before = await json<{ updatedAt: number }>(read);
  expect(before).toMatchObject({
    key: bug.key,
    url: bug.url,
    title: "Login fails",
    description: expect.stringContaining("Original report"),
    updatedAt: expect.any(Number),
  });
  const descriptionJson = {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Confirmed on Firefox" }] }],
  };
  const edit = {
    title: "Login fails on Firefox",
    priority: "high",
    descriptionJson,
    baseUpdatedAt: before.updatedAt,
  };
  const updated = await anon.patch(path, { headers, data: edit });
  expect(updated.status()).toBe(200);
  const updatedBug = {
    title: edit.title,
    priority: edit.priority,
    description: "Confirmed on Firefox",
  };
  expect(await updated.json()).toMatchObject(updatedBug);
  expect((await anon.patch(path, { headers, data: edit })).status()).toBe(200);
  expect(
    (
      await anon.patch(path, {
        headers,
        data: { title: "Stale edit", baseUpdatedAt: before.updatedAt },
      })
    ).status(),
  ).toBe(409);
  expect(
    (
      await anon.patch(path, { headers, data: { title: "Tries to close", status: "done" } })
    ).status(),
  ).toBe(400);
  expect((await anon.delete(path, { headers })).status()).toBe(404);
  expect((await anon.delete(`/api/tickets/${bug.id}`, { headers })).status()).toBe(401);
  expect(await (await anon.get(path, { headers })).json()).toMatchObject({
    ...updatedBug,
    status: "todo",
  });

  const history = await json<ActivityResponse>(
    await w.owner.api.get(`/api/tickets/${bug.id}/activity`),
  );
  expect(history.activity.filter((entry) => entry.action === "updated")).toHaveLength(3);
});

test("a workflow key can't add outside images and never reads old ones", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const headers = bearer((await makeKey(w.owner.api, true)).key);
  const bug = await createTicket(w.owner, w.projectId, { type: "bug" });
  const path = `${ticketPath}/${bug.key}`;
  const descriptionJson = {
    type: "doc",
    content: [{ type: "image", attrs: { src: "https://example.invalid/image.png" } }],
  };
  expect((await anon.patch(path, { headers, data: { descriptionJson } })).status()).toBe(400);

  // Simulate a description saved before the API checked image sources.
  await db
    .update(tickets)
    .set({ descriptionJson: JSON.stringify(descriptionJson) })
    .where(eq(tickets.id, bug.id));
  expect(await (await anon.get(path, { headers })).json()).toMatchObject({
    descriptionJson: { type: "doc", content: [{ type: "paragraph" }] },
  });
});

test("only the claimant can send an open bug to review, and a retry keeps one test result", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const [ownerKey, adminKey] = await Promise.all([
    makeKey(w.owner.api, true),
    makeKey(w.admin.api, true),
  ]);
  const bug = await createTicket(w.member, w.projectId, { type: "bug" });
  const path = `${ticketPath}/${bug.key}`;
  const [ownerClaim, adminClaim] = await Promise.all([
    anon.post(`${path}/claim`, { headers: bearer(ownerKey.key) }),
    anon.post(`${path}/claim`, { headers: bearer(adminKey.key) }),
  ]);
  expect([ownerClaim.status(), adminClaim.status()].sort()).toEqual([200, 409]);
  const headers = bearer(ownerClaim.ok() ? ownerKey.key : adminKey.key);
  const rejected = bearer(ownerClaim.ok() ? adminKey.key : ownerKey.key);
  const report = { testsPassed: true, testResult: "npm test passed" };
  expect((await anon.post(`${path}/review`, { headers: rejected, data: report })).status()).toBe(
    403,
  );
  expect(
    (
      await anon.post(`${path}/review`, { headers, data: { ...report, testsPassed: false } })
    ).status(),
  ).toBe(400);

  const transitions = await Promise.all(
    Array.from({ length: 2 }, () => anon.post(`${path}/review`, { headers, data: report })),
  );
  for (const res of transitions) {
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ status: "in_review" });
  }
  const results = await db
    .select({ body: comments.bodyText })
    .from(comments)
    .where(and(eq(comments.organizationId, w.orgId), eq(comments.ticketId, bug.id)));
  expect(results).toEqual([{ body: "Test result reported via API: npm test passed" }]);
});

test("evidence downloads are scoped to the bug and require a workflow key", async ({
  createWorld,
  anon,
  baseURL,
}) => {
  const w = await createWorld();
  const { key } = await makeKey(w.owner.api, true);
  const { key: ordinary } = await makeKey(w.owner.api);
  const headers = bearer(key);
  const bug = await createTicket(w.owner, w.projectId, { type: "bug" });
  const another = await createTicket(w.owner, w.projectId, { type: "bug" });
  const id = crypto.randomUUID();
  await db.insert(attachments).values({
    id,
    organizationId: w.orgId,
    ticketId: bug.id,
    r2Key: `org/${w.orgId}/tickets/${bug.id}/fixture.png`,
    fileName: "fixture.png",
    contentType: "image/png",
    sizeBytes: 42,
    uploadedBy: w.owner.id,
    createdAt: Date.now(),
  });
  const path = `${ticketPath}/${bug.key}/attachments/${id}/content`;
  expect(await (await anon.get(`${ticketPath}/${bug.key}`, { headers })).json()).toMatchObject({
    attachments: [{ id, url: new URL(path, baseURL).href }],
  });
  expect((await anon.get(path, { headers: bearer(ordinary), maxRedirects: 0 })).status()).toBe(403);
  expect(
    (
      await anon.get(`${ticketPath}/${another.key}/attachments/${id}/content`, {
        headers,
        maxRedirects: 0,
      })
    ).status(),
  ).toBe(404);
  const response = await anon.get(path, { headers, maxRedirects: 0 });
  expect(response.status()).toBe(302);
  expect(response.headers()["cache-control"]).toBe("no-store");
  await db.update(attachments).set({ deletedAt: Date.now() }).where(eq(attachments.id, id));
  expect((await anon.get(path, { headers, maxRedirects: 0 })).status()).toBe(404);
});

test("a workflow key comments on a bug as its owner, with activity and notifications", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const other = await createWorld("Other workspace");
  const { key } = await makeKey(w.owner.api, true);
  const { key: ordinary } = await makeKey(w.admin.api);
  const { key: memberLoggingKey } = await makeKey(w.member.api);
  const { key: memberWorkflowKey } = await makeKey(w.member.api, true);
  const headers = bearer(key);
  const bug = await createTicket(w.member, w.projectId, { type: "bug" });
  const task = await createTicket(w.owner, w.projectId, { type: "task" });
  const foreignId = await createProject(other.orgId, other.owner.id, "OTHER");
  const foreign = await createTicket(other.owner, foreignId, { type: "bug" });
  const bodyJson = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Root cause found, " },
          { type: "mention", attrs: { id: w.admin.id, label: "Admin" } },
        ],
      },
    ],
  };
  const path = `${ticketPath}/${bug.key}/comments`;

  for (const rejected of [ordinary, memberLoggingKey]) {
    expect(
      (await anon.post(path, { headers: bearer(rejected), data: { bodyJson } })).status(),
    ).toBe(403);
  }
  for (const data of [
    {},
    { body: "plain text" },
    { bodyJson, extra: true },
    { bodyJson: { type: "doc", content: [] } },
  ]) {
    const res = await anon.post(path, { headers, data });
    expect(res.status()).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: expect.any(String) } });
  }
  for (const unavailable of [
    `${ticketPath}/WEB-99999`,
    `${ticketPath}/${task.key}`,
    `${ticketPath}/${foreign.key}`,
  ]) {
    expect(
      (await anon.post(`${unavailable}/comments`, { headers, data: { bodyJson } })).status(),
    ).toBe(404);
  }

  const created = await anon.post(path, { headers, data: { bodyJson } });
  expect(created.status()).toBe(201);
  const comment = await json<CommentDto>(created);
  expect(comment).toMatchObject({ ticketId: bug.id, author: { id: w.owner.id }, bodyJson });

  const list = await json<CommentsResponse>(
    await w.member.api.get(`/api/tickets/${bug.id}/comments`),
  );
  expect(list.comments).toEqual([comment]);
  const history = await json<ActivityResponse>(
    await w.member.api.get(`/api/tickets/${bug.id}/activity`),
  );
  expect(history.activity).toContainEqual(
    expect.objectContaining({
      action: "commented",
      actor: expect.objectContaining({ id: w.owner.id }),
      newValue: { commentId: comment.id },
    }),
  );
  const types = async (u: typeof w.member) =>
    (await json<NotificationsResponse>(await u.api.get("/api/notifications"))).notifications.map(
      (n) => n.type,
    );
  expect(await types(w.member)).toEqual(["commented"]);
  expect(await types(w.admin)).toEqual(["mentioned"]);

  const byMember = await anon.post(path, {
    headers: bearer(memberWorkflowKey),
    data: { bodyJson },
  });
  expect(byMember.status()).toBe(201);
  expect(await byMember.json()).toMatchObject({ author: { id: w.member.id } });
});
