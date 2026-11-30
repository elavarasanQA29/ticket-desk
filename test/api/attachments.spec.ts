import { and, eq } from "drizzle-orm";
import { MAX_ATTACHMENT_BYTES } from "@shared/attachments";
import type { AttachmentDto, StartUploadResponse, TicketDetail } from "@shared/schemas";
import { activity, attachments, comments, tickets } from "../../src/server/db/schema";
import { createTicket, db, expect, json, test } from "../support/fixtures";
import { listKeys, skipWithoutR2, upload, type UploadFile } from "../support/r2";

const PNG_BYTES = [0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4];

const png = (name = "shot.png"): UploadFile => ({
  name,
  mimeType: "image/png",
  buffer: Buffer.from(PNG_BYTES),
});

/** Step 1 only: ask for a signed upload URL. */
function startUpload(
  api: Parameters<typeof upload>[0],
  ticketId: string,
  body: { fileName: string; contentType: string; sizeBytes: number },
) {
  return api.post(`/api/tickets/${ticketId}/attachments/uploads`, { data: body });
}

async function ticketRow(id: string) {
  return db.query.tickets.findFirst({ where: eq(tickets.id, id) });
}

test.describe("upload", () => {
  test("stores the file, bumps the count and logs history", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    const res = await upload(w.member.api, t.id, png(), { width: 640, height: 480 });
    expect(res.status()).toBe(201);
    const dto = await json<AttachmentDto>(res);
    expect(dto).toMatchObject({
      fileName: "shot.png",
      contentType: "image/png",
      sizeBytes: 8,
      width: 640,
      height: 480,
      commentId: null,
      url: `/api/attachments/${dto.id}/content`,
    });
    expect(dto.uploadedBy.id).toBe(w.member.id);

    expect((await ticketRow(t.id))?.attachmentCount).toBe(1);
    const log = await db
      .select()
      .from(activity)
      .where(and(eq(activity.ticketId, t.id), eq(activity.action, "attached")));
    expect(log).toHaveLength(1);
    expect(JSON.parse(log[0]?.newValue ?? "null")).toEqual({ id: dto.id, fileName: "shot.png" });

    const detail = await json<TicketDetail>(await w.owner.api.get(`/api/tickets/${t.key}`));
    expect(detail.attachments.map((a) => a.id)).toEqual([dto.id]);
    expect(detail.attachmentCount).toBe(1);
  });

  test("rejects files over 25 MB with 413 FILE_TOO_LARGE", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    // Refused before any upload URL is signed.
    const res = await startUpload(w.owner.api, t.id, {
      fileName: "big.bin",
      contentType: "application/octet-stream",
      sizeBytes: MAX_ATTACHMENT_BYTES + 1,
    });
    expect(res.status()).toBe(413);
    expect((await json<{ error: { code: string } }>(res)).error.code).toBe("FILE_TOO_LARGE");
    expect((await ticketRow(t.id))?.attachmentCount).toBe(0);
  });

  test("R2 refuses a different size or type than the URL was signed for", async ({
    createWorld,
  }) => {
    await skipWithoutR2();
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const signed = await json<StartUploadResponse>(
      await startUpload(w.owner.api, t.id, {
        fileName: "small.png",
        contentType: "image/png",
        sizeBytes: 8,
      }),
    );
    const bigger = await fetch(signed.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: new Uint8Array(1024),
    });
    expect(bigger.ok).toBe(false);
    const otherType = await fetch(signed.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "text/html" },
      body: new Uint8Array(8),
    });
    expect(otherType.ok).toBe(false);
    // Nothing reached the bucket, so there is nothing to complete.
    const complete = await w.owner.api.post(`/api/tickets/${t.id}/attachments`, {
      data: { uploadId: signed.uploadId, fileName: "small.png" },
    });
    expect(complete.status()).toBe(404);
  });

  test("accepts a file of exactly 25 MB", async ({ createWorld }) => {
    // 25 MB really goes to R2: allow for a slow uplink.
    test.setTimeout(300_000);
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const file = {
      name: "ok",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(MAX_ATTACHMENT_BYTES),
    };
    expect((await upload(w.owner.api, t.id, file)).status()).toBe(201);
  });

  test("needs a session, and hides tickets of other organizations", async ({
    createWorld,
    anon,
  }) => {
    const a = await createWorld("A");
    const b = await createWorld("B");
    const t = await createTicket(a.owner, a.projectId);
    const attachment = {
      fileName: "test.png",
      contentType: "image/png",
      sizeBytes: PNG_BYTES.length,
    };
    // The API denies access before issuing a signed URL, so this test needs no bucket.
    expect((await startUpload(anon, t.id, attachment)).status()).toBe(401);
    expect((await startUpload(b.owner.api, t.id, attachment)).status()).toBe(404);
  });

  test("only takes a commentId from the same ticket", async ({ createWorld }) => {
    const w = await createWorld();
    const t1 = await createTicket(w.owner, w.projectId);
    const t2 = await createTicket(w.owner, w.projectId);
    const commentId = crypto.randomUUID();
    await db.insert(comments).values({
      id: commentId,
      organizationId: w.orgId,
      ticketId: t1.id,
      authorId: w.owner.id,
      bodyJson: "{}",
      bodyText: "",
      createdAt: Date.now(),
    });
    expect((await upload(w.owner.api, t2.id, png(), { commentId })).status()).toBe(404);
    const ok = await upload(w.owner.api, t1.id, png(), { commentId });
    expect(ok.status()).toBe(201);
    expect((await json<AttachmentDto>(ok)).commentId).toBe(commentId);
  });
});

test.describe("content", () => {
  test("redirects to a signed R2 URL that serves the image inline", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const dto = await json<AttachmentDto>(await upload(w.owner.api, t.id, png("Bild ä.png")));

    // The app only checks access and redirects: the bytes come from R2, not from our origin.
    const redirect = await w.member.api.get(dto.url, { maxRedirects: 0 });
    expect(redirect.status()).toBe(302);
    expect(new URL(redirect.headers().location ?? "").hostname).toMatch(
      /\.r2\.cloudflarestorage\.com$/,
    );

    const res = await w.member.api.get(dto.url);
    expect(res.status()).toBe(200);
    const headers = res.headers();
    expect(headers["content-type"]).toBe("image/png");
    expect(headers["content-disposition"]).toBe(
      `inline; filename="Bild _.png"; filename*=UTF-8''Bild%20%C3%A4.png`,
    );
    expect(headers["cache-control"]).toBe("private, max-age=3600");
    expect([...(await res.body())]).toEqual(PNG_BYTES);

    const download = await w.member.api.get(`${dto.url}?download=1`);
    expect(download.headers()["content-disposition"]).toMatch(/^attachment;/);
  });

  test("never serves HTML or SVG inline", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    for (const file of [
      { name: "x.html", mimeType: "text/html", buffer: Buffer.from("<script>alert(1)</script>") },
      { name: "x.svg", mimeType: "image/svg+xml", buffer: Buffer.from("<svg onload=alert(1)/>") },
    ]) {
      const dto = await json<AttachmentDto>(await upload(w.owner.api, t.id, file));
      const res = await w.owner.api.get(dto.url);
      expect(res.headers()["content-disposition"]).toMatch(/^attachment;/);
    }
  });

  test("answers byte ranges with 206", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const dto = await json<AttachmentDto>(await upload(w.owner.api, t.id, png()));
    const res = await w.owner.api.get(dto.url, { headers: { Range: "bytes=2-4" } });
    expect(res.status()).toBe(206);
    expect(res.headers()["content-range"]).toBe("bytes 2-4/8");
    expect([...(await res.body())]).toEqual([0x4e, 0x47, 1]);
  });

  test("is 401 logged out and 404 for another organization or a deleted ticket", async ({
    createWorld,
    anon,
  }) => {
    const a = await createWorld("A");
    const b = await createWorld("B");
    const t = await createTicket(a.owner, a.projectId);
    const dto = await json<AttachmentDto>(await upload(a.owner.api, t.id, png()));

    expect((await anon.get(dto.url)).status()).toBe(401);
    expect((await b.owner.api.get(dto.url)).status()).toBe(404);

    await a.owner.api.delete(`/api/tickets/${t.id}`);
    expect((await a.owner.api.get(dto.url)).status()).toBe(404);
  });
});

test.describe("delete", () => {
  test("lets the uploader or an admin delete, nobody else", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const mine = await json<AttachmentDto>(await upload(w.member.api, t.id, png()));
    const owners = await json<AttachmentDto>(await upload(w.owner.api, t.id, png()));

    expect((await w.member.api.delete(`/api/attachments/${owners.id}`)).status()).toBe(403);
    expect((await w.member.api.delete(`/api/attachments/${mine.id}`)).status()).toBe(200);
    expect((await w.admin.api.delete(`/api/attachments/${owners.id}`)).status()).toBe(200);

    expect((await ticketRow(t.id))?.attachmentCount).toBe(0);
    expect((await w.owner.api.get(mine.url)).status()).toBe(404);
    expect((await w.owner.api.delete(`/api/attachments/${mine.id}`)).status()).toBe(404);
    // The rows stay (soft delete, for history) but the files are gone from R2.
    const rows = await db.select().from(attachments).where(eq(attachments.ticketId, t.id));
    expect(rows.every((r) => r.deletedAt !== null)).toBe(true);
    expect(await listKeys(`org/${w.orgId}/`)).toEqual([]);
    const log = await db
      .select()
      .from(activity)
      .where(and(eq(activity.ticketId, t.id), eq(activity.action, "attachment_deleted")));
    expect(log).toHaveLength(2);
  });

  test("hides attachments of other organizations", async ({ createWorld }) => {
    const a = await createWorld("A");
    const b = await createWorld("B");
    const t = await createTicket(a.owner, a.projectId);
    const dto = await json<AttachmentDto>(await upload(a.owner.api, t.id, png()));
    expect((await b.owner.api.delete(`/api/attachments/${dto.id}`)).status()).toBe(404);
  });
});
