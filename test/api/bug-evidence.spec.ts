/**
 * Evidence on API-logged Bugs: POST /api/v1/tickets/:key/attachments/uploads and
 * POST /api/v1/tickets/:key/attachments.
 * Cases marked "R2" upload to the bucket in .env.test and skip when it is unreachable; the rest
 * only sign URLs or fail before storage is touched.
 */
import type { APIRequestContext, APIResponse } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import type { ApiError } from "@shared/api";
import { MAX_ATTACHMENT_BYTES } from "@shared/attachments";
import {
  bugAttachmentResponseSchema,
  createApiKeyResponseSchema,
  createBugResponseSchema,
  startUploadResponseSchema,
  type ActivityResponse,
  type TicketDetail,
} from "@shared/schemas";
import { activity, attachments, tickets } from "../../src/server/db/schema";
import { createTicket, db, expect, json, test, type World } from "../support/fixtures";
import { listKeys, skipWithoutR2 } from "../support/r2";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2]);
const WEBM = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81]);

type Evidence = { fileName: string; contentType: string; buffer: Buffer };
const png = (fileName = "repro.png"): Evidence => ({
  fileName,
  contentType: "image/png",
  buffer: PNG,
});

async function makeKey(api: APIRequestContext, name = "Bug logger") {
  const res = await api.post("/api/api-keys", { data: { name } });
  expect(res.status()).toBe(201);
  return createApiKeyResponseSchema.parse(await res.json());
}

async function logBug(anon: APIRequestContext, key: string) {
  const res = await anon.post("/api/v1/tickets", {
    headers: { Authorization: `Bearer ${key}` },
    data: { title: "Save button does nothing" },
  });
  expect(res.status()).toBe(201);
  return createBugResponseSchema.parse(await res.json());
}

const bearer = (key: string | undefined): Record<string, string> =>
  key ? { Authorization: `Bearer ${key}` } : {};

function startUpload(
  anon: APIRequestContext,
  key: string | undefined,
  ticketKey: string,
  data: unknown,
) {
  return anon.post(`/api/v1/tickets/${ticketKey}/attachments/uploads`, {
    headers: bearer(key),
    data,
  });
}

function complete(
  anon: APIRequestContext,
  key: string | undefined,
  ticketKey: string,
  data: unknown,
) {
  return anon.post(`/api/v1/tickets/${ticketKey}/attachments`, { headers: bearer(key), data });
}

const describe = (file: Evidence) => ({
  fileName: file.fileName,
  contentType: file.contentType,
  sizeBytes: file.buffer.length,
});

/** Step 1 + the PUT to R2, as scripts/log-bug.mjs does it. */
async function put(anon: APIRequestContext, key: string, ticketKey: string, file: Evidence) {
  await skipWithoutR2();
  const started = await startUpload(anon, key, ticketKey, describe(file));
  expect(started.status()).toBe(201);
  const { uploadId, uploadUrl, contentType } = startUploadResponseSchema.parse(
    await started.json(),
  );
  const send = () =>
    fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(file.buffer.byteLength),
        "If-None-Match": "*",
      },
      body: new Uint8Array(file.buffer),
    });
  let res = await send();
  // R2 now and then answers 503; one retry keeps the suite stable (same as support/r2.ts).
  if (res.status === 503) res = await send();
  if (!res.ok) throw new Error(`R2 PUT failed (${res.status}): ${await res.text()}`);
  return { uploadId, uploadUrl, contentType };
}

async function expectError(res: APIResponse, status: number, code: string) {
  expect(res.status()).toBe(status);
  expect((await json<ApiError>(res)).error).toMatchObject({ code, message: expect.any(String) });
}

async function evidenceState(ticketId: string) {
  const ticket = await db.query.tickets.findFirst({ where: eq(tickets.id, ticketId) });
  const rows = await db.select().from(attachments).where(eq(attachments.ticketId, ticketId));
  const log = await db
    .select()
    .from(activity)
    .where(and(eq(activity.ticketId, ticketId), eq(activity.action, "attached")));
  return { count: ticket?.attachmentCount, rows, log };
}

/** An admin-owned key and a Bug it logged. */
async function bugWithKey(w: World, anon: APIRequestContext) {
  const { key, apiKey } = await makeKey(w.admin.api);
  const bug = await logBug(anon, key);
  return { key, apiKey, bug };
}

test.describe("start upload", () => {
  test("signs a scoped upload for the key that logged the Bug", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, apiKey, bug } = await bugWithKey(w, anon);
    const res = await startUpload(anon, key, bug.key, describe(png()));
    expect(res.status()).toBe(201);
    const body = await json<Record<string, unknown>>(res);
    expect(Object.keys(body).sort()).toEqual(["contentType", "expiresAt", "uploadId", "uploadUrl"]);
    const started = startUploadResponseSchema.parse(body);
    expect(started.contentType).toBe("image/png");
    const url = new URL(started.uploadUrl);
    expect(decodeURIComponent(url.pathname)).toContain(
      `/org/${w.orgId}/tickets/${bug.id}/api/${started.uploadId}/repro.png`,
    );
    expect(url.searchParams.get("X-Amz-Expires")).toBe("3600");
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toContain("if-none-match");
    expect(started.uploadUrl).not.toContain(apiKey.id);
    expect(started.uploadUrl).not.toContain(w.admin.id);

    // Lower-case keys and video types work too; nothing is recorded until step 2.
    const video = await startUpload(anon, key, bug.key.toLowerCase(), {
      fileName: "repro.webm",
      contentType: "video/webm",
      sizeBytes: WEBM.length,
    });
    expect(video.status()).toBe(201);
    expect((await evidenceState(bug.id)).count).toBe(0);
  });

  test("the activity API never shows the key's record id", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { apiKey, bug } = await bugWithKey(w, anon);
    const res = await w.member.api.get(`/api/tickets/${bug.id}/activity`);
    const history = await json<ActivityResponse>(res);
    expect(history.activity).toMatchObject([
      { action: "created", newValue: { apiKeyName: "Bug logger" } },
    ]);
    expect(JSON.stringify(history)).not.toContain(apiKey.id);
  });

  test("rejects malformed, empty, oversized and unsupported evidence", async ({
    createWorld,
    anon,
  }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const start = (data: unknown) => startUpload(anon, key, bug.key, data);

    await expectError(await start({ contentType: "image/png", sizeBytes: 10 }), 400, "VALIDATION");
    await expectError(await start({ ...describe(png()), sizeBytes: -1 }), 400, "VALIDATION");
    await expectError(await start({ ...describe(png()), sizeBytes: 1.5 }), 400, "VALIDATION");
    await expectError(await start({ ...describe(png()), sizeBytes: 0 }), 400, "VALIDATION");
    await expectError(
      await start({ ...describe(png()), sizeBytes: MAX_ATTACHMENT_BYTES + 1 }),
      413,
      "FILE_TOO_LARGE",
    );
    for (const contentType of ["image/gif", "text/html", "image/svg+xml", "", "video/quicktime"]) {
      await expectError(
        await start({ ...describe(png()), contentType }),
        415,
        "UNSUPPORTED_FILE_TYPE",
      );
    }
    const notJson = await anon.post(`/api/v1/tickets/${bug.key}/attachments/uploads`, {
      headers: { ...bearer(key), "Content-Type": "application/json" },
      data: "{",
    });
    await expectError(notJson, 400, "VALIDATION");

    // The exact cap is accepted.
    const max = await start({ ...describe(png()), sizeBytes: MAX_ATTACHMENT_BYTES });
    expect(max.status()).toBe(201);
  });

  test("rejects a bad completion body before touching storage", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    await expectError(
      await complete(anon, key, bug.key, { uploadId: "not-a-uuid", fileName: "a.png" }),
      400,
      "VALIDATION",
    );
    await expectError(
      await complete(anon, key, bug.key, { uploadId: crypto.randomUUID() }),
      400,
      "VALIDATION",
    );
  });
});

test.describe("scope", () => {
  test("needs a valid, unrevoked key", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, apiKey, bug } = await bugWithKey(w, anon);
    const body = describe(png());
    await expectError(await startUpload(anon, undefined, bug.key, body), 401, "INVALID_API_KEY");
    await expectError(
      await startUpload(anon, `${key.slice(0, -1)}${key.endsWith("x") ? "y" : "x"}`, bug.key, body),
      401,
      "INVALID_API_KEY",
    );

    expect((await w.admin.api.delete(`/api/api-keys/${apiKey.id}`)).status()).toBe(200);
    await expectError(await startUpload(anon, key, bug.key, body), 401, "INVALID_API_KEY");
    await expectError(
      await complete(anon, key, bug.key, { uploadId: crypto.randomUUID(), fileName: "a.png" }),
      401,
      "INVALID_API_KEY",
    );
  });

  test("only the exact key that logged the Bug may add evidence", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const other = await createWorld("Other");
    const { bug } = await bugWithKey(w, anon);
    const sameUser = await makeKey(w.admin.api, "Second key");
    const owner = await makeKey(w.owner.api, "Owner key");
    const foreign = await makeKey(other.admin.api, "Foreign key");
    const uiTicket = await createTicket(w.admin, w.projectId, { type: "bug" });
    const body = describe(png());
    const finish = { uploadId: crypto.randomUUID(), fileName: "repro.png" };

    for (const key of [sameUser.key, owner.key, foreign.key]) {
      const started = await startUpload(anon, key, bug.key, body);
      await expectError(started, 404, "NOT_FOUND");
      expect(await started.text()).not.toContain(bug.id);
      await expectError(await complete(anon, key, bug.key, finish), 404, "NOT_FOUND");
    }
    // A ticket its owner created in the app, or one that does not exist, looks the same.
    for (const ticketKey of [uiTicket.key, "WEB-999", "not-a-key"]) {
      await expectError(await startUpload(anon, sameUser.key, ticketKey, body), 404, "NOT_FOUND");
    }
    // Control: the foreign key reaches the WEB-1 it logged in its own org, never ours.
    const theirs = await logBug(anon, foreign.key);
    expect(theirs.key).toBe(bug.key);
    const started = startUploadResponseSchema.parse(
      await (await startUpload(anon, foreign.key, theirs.key, body)).json(),
    );
    expect(started.uploadUrl).toContain(`/org/${other.orgId}/tickets/${theirs.id}/api/`);
    expect((await evidenceState(bug.id)).count).toBe(0);
  });

  test("a deleted Bug or archived board takes no evidence", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const body = describe(png());

    expect((await w.admin.api.delete(`/api/tickets/${bug.id}`)).status()).toBe(200);
    await expectError(await startUpload(anon, key, bug.key, body), 404, "NOT_FOUND");
    expect((await w.admin.api.post(`/api/tickets/${bug.id}/restore`)).status()).toBe(200);
    expect((await startUpload(anon, key, bug.key, body)).status()).toBe(201);

    const archived = await w.owner.api.patch(`/api/projects/${w.projectId}`, {
      data: { archived: true },
    });
    expect(archived.status()).toBe(200);
    await expectError(await startUpload(anon, key, bug.key, body), 404, "NOT_FOUND");
    await expectError(
      await complete(anon, key, bug.key, { uploadId: crypto.randomUUID(), fileName: "a.png" }),
      404,
      "NOT_FOUND",
    );
  });
});

test.describe("complete (R2)", () => {
  test("records the evidence once and preserves the bytes of a completed upload", async ({
    createWorld,
    anon,
  }) => {
    const w = await createWorld();
    const { key, apiKey, bug } = await bugWithKey(w, anon);
    const { uploadId, uploadUrl, contentType } = await put(anon, key, bug.key, png());

    const res = await complete(anon, key, bug.key, { uploadId, fileName: "repro.png" });
    expect(res.status()).toBe(201);
    const body = await json<Record<string, unknown>>(res);
    expect(body).toEqual({ id: uploadId, fileName: "repro.png" });
    expect(bugAttachmentResponseSchema.parse(body).id).toBe(uploadId);
    expect(JSON.stringify(body)).not.toContain(apiKey.id);

    const replacement = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(PNG.byteLength),
        "If-None-Match": "*",
      },
      body: new Uint8Array(PNG.byteLength),
    });
    expect(replacement.status).toBe(412);

    const retry = await complete(anon, key, bug.key, { uploadId, fileName: "repro.png" });
    expect(retry.status()).toBe(200);
    expect(await retry.json()).toEqual({ id: uploadId, fileName: "repro.png" });

    const state = await evidenceState(bug.id);
    expect(state.count).toBe(1);
    expect(state.rows).toMatchObject([
      {
        id: uploadId,
        organizationId: w.orgId,
        contentType: "image/png",
        sizeBytes: PNG.length,
        uploadedBy: w.admin.id,
        commentId: null,
        deletedAt: null,
      },
    ]);
    expect(state.log).toHaveLength(1);
    expect(state.log[0]?.actorId).toBe(w.admin.id);
    expect(JSON.parse(state.log[0]?.newValue ?? "null")).toEqual({
      id: uploadId,
      fileName: "repro.png",
    });

    // The team sees it like any other attachment.
    const detail = await json<TicketDetail>(await w.member.api.get(`/api/tickets/${bug.key}`));
    expect(detail.attachments).toMatchObject([
      { id: uploadId, fileName: "repro.png", uploadedBy: { id: w.admin.id } },
    ]);
  });

  test("a started upload cannot be recorded after the ticket is deleted", async ({
    createWorld,
    anon,
  }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const { uploadId } = await put(anon, key, bug.key, png());

    expect((await w.admin.api.delete(`/api/tickets/${bug.id}`)).status()).toBe(200);
    await expectError(
      await complete(anon, key, bug.key, { uploadId, fileName: "repro.png" }),
      404,
      "NOT_FOUND",
    );
    expect(await evidenceState(bug.id)).toEqual({ count: 0, rows: [], log: [] });
  });

  test("concurrent completions record one attachment", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const { uploadId } = await put(anon, key, bug.key, png());
    const results = await Promise.all(
      Array.from({ length: 4 }, () =>
        complete(anon, key, bug.key, { uploadId, fileName: "repro.png" }),
      ),
    );
    const statuses = results.map((r) => r.status()).sort();
    expect(statuses.filter((s) => s === 201).length).toBeLessThanOrEqual(1);
    expect(statuses.every((s) => s === 200 || s === 201)).toBe(true);
    for (const r of results)
      expect(await r.json()).toEqual({ id: uploadId, fileName: "repro.png" });
    const state = await evidenceState(bug.id);
    expect(state.count).toBe(1);
    expect(state.rows).toHaveLength(1);
    expect(state.log).toHaveLength(1);
  });

  test("records a WebM screen recording", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const file = { fileName: "repro.webm", contentType: "video/webm", buffer: WEBM };
    const { uploadId } = await put(anon, key, bug.key, file);
    const res = await complete(anon, key, bug.key, { uploadId, fileName: file.fileName });
    expect(res.status()).toBe(201);
    expect((await evidenceState(bug.id)).rows).toMatchObject([{ contentType: "video/webm" }]);
  });

  test("bytes that are not the declared type are refused and removed", async ({
    createWorld,
    anon,
  }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const fake = { fileName: "page.png", contentType: "image/png", buffer: Buffer.from("<html>") };
    const { uploadId } = await put(anon, key, bug.key, fake);
    await expectError(
      await complete(anon, key, bug.key, { uploadId, fileName: fake.fileName }),
      415,
      "UNSUPPORTED_FILE_TYPE",
    );
    expect(await listKeys(`org/${w.orgId}/tickets/${bug.id}/`)).toEqual([]);
    const state = await evidenceState(bug.id);
    expect(state.count).toBe(0);
    expect(state.log).toEqual([]);
  });

  test("an upload must exist, under the name it was started with", async ({
    createWorld,
    anon,
  }) => {
    await skipWithoutR2();
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    await expectError(
      await complete(anon, key, bug.key, { uploadId: crypto.randomUUID(), fileName: "a.png" }),
      404,
      "NOT_FOUND",
    );
    const { uploadId } = await put(anon, key, bug.key, png("repro.png"));
    await expectError(
      await complete(anon, key, bug.key, { uploadId, fileName: "other.png" }),
      404,
      "NOT_FOUND",
    );
    expect((await evidenceState(bug.id)).count).toBe(0);
  });

  test("browser and API uploads can't complete each other", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const { uploadId } = await put(anon, key, bug.key, png());
    const viaSession = await w.admin.api.post(`/api/tickets/${bug.id}/attachments`, {
      data: { uploadId, fileName: "repro.png" },
    });
    await expectError(viaSession, 404, "NOT_FOUND");

    const browser = await w.admin.api.post(`/api/tickets/${bug.id}/attachments/uploads`, {
      data: describe(png()),
    });
    expect(browser.status()).toBe(201);
    const browserUpload = startUploadResponseSchema.parse(await browser.json());
    const put2 = await fetch(browserUpload.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": browserUpload.contentType },
      body: new Uint8Array(PNG),
    });
    expect(put2.ok).toBe(true);
    await expectError(
      await complete(anon, key, bug.key, {
        uploadId: browserUpload.uploadId,
        fileName: "repro.png",
      }),
      404,
      "NOT_FOUND",
    );
    expect((await evidenceState(bug.id)).count).toBe(0);
  });

  test("evidence the team deleted is not brought back by a retry", async ({
    createWorld,
    anon,
  }) => {
    const w = await createWorld();
    const { key, bug } = await bugWithKey(w, anon);
    const { uploadId } = await put(anon, key, bug.key, png());
    expect((await complete(anon, key, bug.key, { uploadId, fileName: "repro.png" })).status()).toBe(
      201,
    );
    expect((await w.admin.api.delete(`/api/attachments/${uploadId}`)).status()).toBe(200);
    await expectError(
      await complete(anon, key, bug.key, { uploadId, fileName: "repro.png" }),
      409,
      "ALREADY_ATTACHED",
    );
    const state = await evidenceState(bug.id);
    expect(state.count).toBe(0);
    expect(state.log).toHaveLength(1);
  });
});
