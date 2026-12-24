import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { promisify } from "node:util";
import type { APIRequestContext, APIResponse } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import type { ApiError } from "@shared/api";
import {
  allApiKeysResponseSchema,
  apiKeysResponseSchema,
  createApiKeyResponseSchema,
  createBugResponseSchema,
  type ActivityResponse,
  type BoardResponse,
  type NotificationsResponse,
  type TicketDetail,
} from "@shared/schemas";
import { apiKeys, member, projects, tickets, user } from "../../src/server/db/schema";
import {
  createLabel,
  createProject,
  db,
  expect,
  json,
  test,
  type World,
} from "../support/fixtures";

const KEY_PATH = "/api/api-keys";
const TICKET_PATH = "/api/v1/tickets";
const KEY_NAME = "Claude bug logger";

async function makeKey(api: APIRequestContext, name = KEY_NAME) {
  const res = await api.post(KEY_PATH, { data: { name } });
  expect(res.status()).toBe(201);
  expect(res.headers()["cache-control"]).toBe("no-store");
  return createApiKeyResponseSchema.parse(await res.json());
}

function createBug(api: APIRequestContext, key: string | undefined, data: Record<string, unknown>) {
  return api.post(TICKET_PATH, {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    data,
  });
}

async function expectError(res: APIResponse, status: number, code: string) {
  expect(res.status()).toBe(status);
  expect((await json<ApiError>(res)).error).toMatchObject({ code, message: expect.any(String) });
}

function newBug(w: World) {
  return { title: "Safari login is broken", assignee_email: w.member.email };
}

async function expectNoTickets(w: World) {
  expect(await db.select().from(tickets).where(eq(tickets.organizationId, w.orgId))).toEqual([]);
  const project = await db.query.projects.findFirst({ where: eq(projects.id, w.projectId) });
  expect(project?.ticketCounter).toBe(0);
}

async function listMine(api: APIRequestContext) {
  return apiKeysResponseSchema.parse(await (await api.get(KEY_PATH)).json()).keys;
}

test("logs a Bug in To Do, assigns the developer, writes history and sends a notification", async ({
  createWorld,
  anon,
  baseURL,
}) => {
  const w = await createWorld();
  const { key, apiKey } = await makeKey(w.admin.api);
  const labelId = await createLabel(w.orgId, w.projectId, "bug-fix");
  const res = await createBug(anon, key, {
    ...newBug(w),
    board: "web",
    assignee_email: w.member.email.toUpperCase(),
    description: "The form never submits.",
    steps_to_reproduce: ["Open the login page", "Click Log in"],
    expected: "Board opens",
    actual: "The form stays open",
    severity: "major",
    priority: "urgent",
    environment: "Safari on macOS",
    labels: ["bug-fix", "bug-fix"],
  });
  expect(res.status()).toBe(201);
  const created = createBugResponseSchema.parse(await res.json());
  expect(created.key).toBe("WEB-1");
  expect(created.url).toBe(`${baseURL ?? ""}/p/WEB/t/WEB-1`);

  const board = await json<BoardResponse>(
    await w.member.api.get(`/api/projects/${w.projectId}/board`),
  );
  expect(board.columns.todo).toMatchObject([
    {
      id: created.id,
      key: "WEB-1",
      type: "bug",
      status: "todo",
      priority: "urgent",
      assignee: { id: w.member.id },
      labels: [{ id: labelId, name: "bug-fix" }],
    },
  ]);
  const detail = await json<TicketDetail>(await w.member.api.get(`/api/tickets/${created.key}`));
  expect(detail.reporter.id).toBe(w.admin.id);
  expect(detail.assignedBy?.id).toBe(w.admin.id);
  expect(detail.descriptionJson).toMatchObject({ type: "doc" });
  const ticket = await db.query.tickets.findFirst({
    where: and(eq(tickets.id, created.id), eq(tickets.organizationId, w.orgId)),
  });
  expect(ticket?.descriptionText).toContain("Severity: major");
  expect(ticket?.descriptionText).toContain("Open the login page");

  const history = await json<ActivityResponse>(
    await w.member.api.get(`/api/tickets/${created.id}/activity`),
  );
  expect(history.activity).toMatchObject([
    { action: "created", actor: { id: w.admin.id }, newValue: { apiKeyName: KEY_NAME } },
  ]);
  const inbox = await json<NotificationsResponse>(await w.member.api.get("/api/notifications"));
  expect(inbox.notifications).toMatchObject([
    { type: "assigned", ticket: { id: created.id }, actor: { id: w.admin.id } },
  ]);
  expect(await listMine(w.admin.api)).toMatchObject([
    { id: apiKey.id, name: KEY_NAME, lastUsedAt: expect.any(Number) },
  ]);
});

test("a member's key creates a Bug with that member as reporter", async ({ createWorld, anon }) => {
  const w = await createWorld();
  const { key } = await makeKey(w.member.api, "QA key");
  const res = await createBug(anon, key, { ...newBug(w), assignee_email: w.admin.email });
  expect(res.status()).toBe(201);
  const created = createBugResponseSchema.parse(await res.json());
  const detail = await json<TicketDetail>(await w.admin.api.get(`/api/tickets/${created.key}`));
  expect(detail).toMatchObject({
    type: "bug",
    status: "todo",
    reporter: { id: w.member.id },
    assignee: { id: w.admin.id },
  });
});

test("rejects missing, incorrect and revoked credentials without creating a ticket", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const { key, apiKey } = await makeKey(w.owner.api);
  const wrongKey = `tdk_${w.orgId}.${"x".repeat(32)}`;
  await expectError(await createBug(w.owner.api, undefined, newBug(w)), 401, "INVALID_API_KEY");
  await expectError(await createBug(anon, wrongKey, newBug(w)), 401, "INVALID_API_KEY");
  expect((await w.owner.api.delete(`${KEY_PATH}/${apiKey.id}`)).ok()).toBe(true);
  await expectError(await createBug(anon, key, newBug(w)), 401, "INVALID_API_KEY");
  await expectNoTickets(w);
});

test("a key keeps working after a role change but stops when its owner is banned or removed", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const { key } = await makeKey(w.admin.api);
  const membership = and(eq(member.organizationId, w.orgId), eq(member.userId, w.admin.id));
  await db.update(member).set({ role: "member" }).where(membership);
  expect((await createBug(anon, key, newBug(w))).status()).toBe(201);

  await db.update(user).set({ banned: true }).where(eq(user.id, w.admin.id));
  await expectError(await createBug(anon, key, newBug(w)), 401, "INVALID_API_KEY");
  await db.update(user).set({ banned: false }).where(eq(user.id, w.admin.id));
  await db.delete(member).where(membership);
  await expectError(await createBug(anon, key, newBug(w)), 401, "INVALID_API_KEY");
});

test("rejects unknown, banned and removed assignees without incrementing the project counter", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const { key } = await makeKey(w.owner.api);
  await expectError(
    await createBug(anon, key, { ...newBug(w), assignee_email: "unknown@example.com" }),
    404,
    "NOT_FOUND",
  );
  await db.update(user).set({ banned: true }).where(eq(user.id, w.member.id));
  await expectError(await createBug(anon, key, newBug(w)), 404, "NOT_FOUND");
  await db.update(user).set({ banned: false }).where(eq(user.id, w.member.id));
  await db
    .delete(member)
    .where(and(eq(member.organizationId, w.orgId), eq(member.userId, w.member.id)));
  await expectError(await createBug(anon, key, newBug(w)), 404, "NOT_FOUND");
  await expectNoTickets(w);
});

test("rejects malformed JSON, a missing title, bad enums and labels from a different project", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const { key } = await makeKey(w.owner.api);
  const otherProject = await createProject(w.orgId, w.owner.id, "OTHER");
  await createLabel(w.orgId, otherProject, "backend");
  const invalid = [
    { assignee_email: w.member.email },
    { ...newBug(w), severity: "severe" },
    { ...newBug(w), priority: "maximum" },
    { ...newBug(w), labels: ["backend"] },
  ];
  for (const body of invalid)
    await expectError(await createBug(anon, key, body), 400, "VALIDATION");
  const malformed = await anon.post(TICKET_PATH, {
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    data: "{",
  });
  await expectError(malformed, 400, "VALIDATION");
  await expectNoTickets(w);
});

test("scopes project, assignee and key management to the organization and hides archived projects", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const other = await createWorld("Other");
  await createProject(other.orgId, other.owner.id, "OTHER");
  const archived = await createProject(w.orgId, w.owner.id, "CLOSED");
  await db.update(projects).set({ archivedAt: Date.now() }).where(eq(projects.id, archived));

  const { key, apiKey } = await makeKey(w.owner.api);
  for (const board of ["OTHER", "CLOSED", "NONE"]) {
    await expectError(await createBug(anon, key, { ...newBug(w), board }), 404, "NOT_FOUND");
  }
  await expectError(
    await createBug(anon, key, { ...newBug(w), assignee_email: other.member.email }),
    404,
    "NOT_FOUND",
  );
  await expectError(
    await createBug(anon, key.replace(w.orgId, other.orgId), newBug(other)),
    401,
    "INVALID_API_KEY",
  );
  expect(await json<unknown>(await other.owner.api.get(`${KEY_PATH}/all`))).toEqual({ keys: [] });
  await expectError(await other.owner.api.delete(`${KEY_PATH}/${apiKey.id}`), 404, "NOT_FOUND");
  await expectNoTickets(w);
  await expectNoTickets(other);
});

test("members create, list and revoke only their own keys", async ({ createWorld, anon }) => {
  const w = await createWorld();
  const adminKey = await makeKey(w.admin.api, "Admin key");
  const memberKey = await makeKey(w.member.api, "Member key");

  await expectError(await anon.get(KEY_PATH), 401, "UNAUTHENTICATED");
  await expectError(
    await anon.post(KEY_PATH, { data: { name: "No session" } }),
    401,
    "UNAUTHENTICATED",
  );
  await expectError(await w.member.api.post(KEY_PATH, { data: { name: " " } }), 400, "VALIDATION");

  expect(await listMine(w.member.api)).toEqual([memberKey.apiKey]);
  expect(await listMine(w.admin.api)).toEqual([adminKey.apiKey]);
  // Someone else's key looks like it doesn't exist.
  await expectError(
    await w.member.api.delete(`${KEY_PATH}/${adminKey.apiKey.id}`),
    404,
    "NOT_FOUND",
  );
  await expectError(await w.member.api.get(`${KEY_PATH}/all`), 403, "FORBIDDEN");
  expect(await listMine(w.admin.api)).toEqual([adminKey.apiKey]);

  expect((await w.member.api.delete(`${KEY_PATH}/${memberKey.apiKey.id}`)).ok()).toBe(true);
  expect(await listMine(w.member.api)).toEqual([]);
  await expectError(await createBug(anon, memberKey.key, newBug(w)), 401, "INVALID_API_KEY");
});

test("admins and owners see every key with its owner and can revoke any of them", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const memberKey = await makeKey(w.member.api, "Member key");
  const ownerKey = await makeKey(w.owner.api, "Owner key");

  for (const api of [w.admin.api, w.owner.api]) {
    const all = allApiKeysResponseSchema.parse(await (await api.get(`${KEY_PATH}/all`)).json());
    expect(all.keys).toHaveLength(2);
    expect(all.keys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: ownerKey.apiKey.id,
          owner: expect.objectContaining({ id: w.owner.id }),
        }),
        expect.objectContaining({
          id: memberKey.apiKey.id,
          owner: expect.objectContaining({ id: w.member.id }),
        }),
      ]),
    );
  }
  expect((await w.admin.api.delete(`${KEY_PATH}/${memberKey.apiKey.id}`)).ok()).toBe(true);
  expect((await w.admin.api.delete(`${KEY_PATH}/${ownerKey.apiKey.id}`)).ok()).toBe(true);
  await expectError(await createBug(anon, memberKey.key, newBug(w)), 401, "INVALID_API_KEY");
  expect(await json<unknown>(await w.owner.api.get(`${KEY_PATH}/all`))).toEqual({ keys: [] });
});

test("persists only the SHA-256 hash and lists only key metadata", async ({ createWorld }) => {
  const w = await createWorld();
  const { apiKey, key } = await makeKey(w.owner.api);
  expect(key).toMatch(/^tdk_[\w-]+\.[\w-]{32}$/);
  const stored = await db.query.apiKeys.findFirst({
    where: and(eq(apiKeys.id, apiKey.id), eq(apiKeys.organizationId, w.orgId)),
  });
  expect(stored?.keyHash).toBe(createHash("sha256").update(key).digest("hex"));
  expect(JSON.stringify(stored)).not.toContain(key);
  expect(await json<unknown>(await w.owner.api.get(KEY_PATH))).toEqual({ keys: [apiKey] });
});

test("rate limits the 31st request under concurrency and resets each key independently", async ({
  createWorld,
  anon,
}) => {
  const w = await createWorld();
  const { key, apiKey } = await makeKey(w.owner.api);
  const second = await makeKey(w.admin.api);
  const responses = await Promise.all(Array.from({ length: 31 }, () => createBug(anon, key, {})));
  expect(responses.map((res) => res.status()).sort()).toEqual([
    ...Array<number>(30).fill(400),
    429,
  ]);
  const limited = responses.find((res) => res.status() === 429);
  if (!limited) throw new Error("The API did not return a rate-limited response.");
  await expectError(limited, 429, "RATE_LIMITED");
  expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
  expect(Number(limited.headers()["retry-after"])).toBeLessThanOrEqual(60);
  await expectError(await createBug(anon, second.key, {}), 400, "VALIDATION");
  await db
    .update(apiKeys)
    .set({ rateWindowStartedAt: Date.now() - 60_000 })
    .where(and(eq(apiKeys.id, apiKey.id), eq(apiKeys.organizationId, w.orgId)));
  await expectError(await createBug(anon, key, {}), 400, "VALIDATION");
  await expectNoTickets(w);
});

test("helper script creates a ticket and reports a revoked key without echoing it", async ({
  createWorld,
  baseURL,
}, testInfo) => {
  const w = await createWorld();
  const { key, apiKey } = await makeKey(w.owner.api);
  const file = testInfo.outputPath("bug.json");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(newBug(w)));
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TICKET_DESK_API_URL: baseURL,
    TICKET_DESK_API_KEY: key,
  };
  delete env.FORCE_COLOR;
  const run = () => promisify(execFile)(process.execPath, ["scripts/log-bug.mjs", file], { env });
  const result = await run();
  expect(result.stdout.trim()).toBe(`Created WEB-1: ${baseURL ?? ""}/p/WEB/t/WEB-1`);
  expect(result.stderr).toBe("");
  expect((await w.owner.api.delete(`${KEY_PATH}/${apiKey.id}`)).ok()).toBe(true);
  await expect(run()).rejects.toMatchObject({
    code: 1,
    stdout: "",
    stderr: "Failed (401): Invalid API key.\n",
  });
});

test("helper script accepts a report on stdin and shows API validation errors", async ({
  createWorld,
  baseURL,
}) => {
  const w = await createWorld();
  const { key } = await makeKey(w.owner.api);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    TICKET_DESK_API_URL: baseURL,
    TICKET_DESK_API_KEY: key,
  };
  delete env.FORCE_COLOR;
  const run = (body: string) => {
    const result = promisify(execFile)(process.execPath, ["scripts/log-bug.mjs", "-"], { env });
    result.child.stdin?.end(body, "utf8");
    return result;
  };

  await expect(run("{")).rejects.toMatchObject({
    code: 1,
    stdout: "",
    stderr: expect.stringMatching(/^Failed \(400\): /),
  });
  await expectNoTickets(w);

  const title = "Échec de la connexion dans Safari";
  const result = await run(JSON.stringify({ ...newBug(w), title }));
  expect(result.stdout.trim()).toBe(`Created WEB-1: ${baseURL ?? ""}/p/WEB/t/WEB-1`);
  expect(result.stderr).toBe("");
  const ticket = await db.query.tickets.findFirst({ where: eq(tickets.organizationId, w.orgId) });
  expect(ticket?.title).toBe(title);
});
