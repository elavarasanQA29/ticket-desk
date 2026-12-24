/** Attachments on R2. */
import { and, eq, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { FILE_TOO_LARGE_MESSAGE, MAX_ATTACHMENT_BYTES, previewKind } from "@shared/attachments";
import {
  completeUploadBodySchema,
  startUploadBodySchema,
  type AttachmentDto,
  type StartUploadResponse,
} from "@shared/schemas";
import { attachments, comments, tickets } from "../db/schema";
import { logActivity } from "../lib/activity";
import { forbidden, HttpError, notFound } from "../lib/errors";
import { deleteFile, headFile, signDownload, signUpload } from "../lib/files";
import { getTicket, invalid, isAdmin } from "../lib/permissions";
import { requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

export const tooLarge = () => new HttpError(413, "FILE_TOO_LARGE", FILE_TOO_LARGE_MESSAGE);

/** Original name, kept for display: no path, no control characters, at most 255 characters. */
export function cleanFileName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return cleaned.slice(0, 255) || "file";
}

/** File name part of the R2 key: ASCII letters, digits, dot, dash and underscore only. */
export function safeKeyName(name: string): string {
  const safe = name
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._]+/, "")
    .slice(0, 100);
  return safe || "file";
}

/** `type/subtype` in lower case, or a generic binary type for anything odd. */
export function cleanContentType(type: string): string {
  const value = type.split(";")[0]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(value)
    ? value
    : "application/octet-stream";
}

/** RFC 6266 header with an ASCII fallback and the full UTF-8 name. */
export function contentDisposition(type: "inline" | "attachment", fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Where an upload lives in R2. Built from the session's organization, the checked ticket and the
 * upload id, so a client can only ever complete an upload into its own ticket.
 */
const objectKey = (orgId: string, ticketId: string, uploadId: string, fileName: string) =>
  `org/${orgId}/tickets/${ticketId}/${uploadId}/${safeKeyName(cleanFileName(fileName))}`;

/**
 * Mounted at /api/tickets/:id/attachments (ticketsRoutes runs requireSession). The browser
 * uploads in two steps, so file bytes never pass through the app:
 *   1. POST /uploads → signed R2 URL for this exact size and type; the browser PUTs the file there.
 *   2. POST /        → the API checks the object in R2 and records the attachment.
 */
export const ticketAttachmentsRoutes = new Hono<AppEnv>()
  .post("/uploads", async (c) => {
    const input = await parseJson(c, startUploadBodySchema);
    const { db, orgId } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id") ?? "");
    if (input.sizeBytes > MAX_ATTACHMENT_BYTES) throw tooLarge();
    if (input.sizeBytes === 0) throw invalid("That file is empty.");

    const uploadId = crypto.randomUUID();
    const contentType = cleanContentType(input.contentType);
    const key = objectKey(orgId, ticket.id, uploadId, input.fileName);
    const signed = await signUpload(key, contentType, input.sizeBytes);
    const body: StartUploadResponse = {
      uploadId,
      uploadUrl: signed.url,
      contentType,
      expiresAt: signed.expiresAt,
    };
    return c.json(body, 201);
  })
  .post("/", async (c) => {
    const input = await parseJson(c, completeUploadBodySchema);
    const { db, orgId, user } = c.var;
    const ticket = await getTicket(db, orgId, c.req.param("id") ?? "");

    const { commentId, uploadId } = input;
    if (commentId) {
      const comment = await db.query.comments.findFirst({
        where: and(
          eq(comments.id, commentId),
          eq(comments.organizationId, orgId),
          eq(comments.ticketId, ticket.id),
          isNull(comments.deletedAt),
        ),
        columns: { id: true },
      });
      if (!comment) throw notFound("Comment not found.");
    }
    const taken = await db.query.attachments.findFirst({
      where: eq(attachments.id, uploadId),
      columns: { id: true },
    });
    if (taken) throw new HttpError(409, "ALREADY_ATTACHED", "This upload is already attached.");

    const r2Key = objectKey(orgId, ticket.id, uploadId, input.fileName);
    const object = await headFile(r2Key);
    if (!object) throw notFound("Upload not found. Try uploading the file again.");
    if (object.sizeBytes > MAX_ATTACHMENT_BYTES) {
      await deleteFile(r2Key);
      throw tooLarge();
    }

    const fileName = cleanFileName(input.fileName);
    // The type R2 stored is the one the upload URL was signed for.
    const contentType = cleanContentType(object.contentType);
    const isImage = previewKind(contentType) === "image";
    const now = Date.now();
    const row = {
      id: uploadId,
      organizationId: orgId,
      ticketId: ticket.id,
      commentId: commentId ?? null,
      r2Key,
      fileName,
      contentType,
      sizeBytes: object.sizeBytes,
      width: isImage ? (input.width ?? null) : null,
      height: isImage ? (input.height ?? null) : null,
      uploadedBy: user.id,
      createdAt: now,
    };
    await db.transaction(async (tx) => {
      await tx.insert(attachments).values(row);
      await tx
        .update(tickets)
        .set({ attachmentCount: sql`${tickets.attachmentCount} + 1`, updatedAt: now })
        .where(and(eq(tickets.id, ticket.id), eq(tickets.organizationId, orgId)));
      await logActivity(
        tx,
        [
          {
            orgId,
            ticketId: ticket.id,
            actorId: user.id,
            action: "attached",
            newValue: { id: uploadId, fileName },
          },
        ],
        now,
      );
    });

    const body: AttachmentDto = {
      id: uploadId,
      fileName,
      contentType,
      sizeBytes: row.sizeBytes,
      width: row.width,
      height: row.height,
      uploadedBy: { id: user.id, name: user.name, email: user.email, image: user.image ?? null },
      createdAt: now,
      commentId: row.commentId,
      url: `/api/attachments/${uploadId}/content`,
    };
    return c.json(body, 201);
  });

/** Alive attachment on an alive ticket of the organization, else 404. */
async function getAttachment(db: AppEnv["Variables"]["db"], orgId: string, id: string) {
  const [row] = await db
    .select({ attachment: attachments })
    .from(attachments)
    .innerJoin(tickets, eq(tickets.id, attachments.ticketId))
    .where(
      and(
        eq(attachments.id, id),
        eq(attachments.organizationId, orgId),
        isNull(attachments.deletedAt),
        eq(tickets.organizationId, orgId),
        isNull(tickets.deletedAt),
      ),
    )
    .limit(1);
  if (!row) throw notFound("File not found.");
  return row.attachment;
}

export const attachmentsRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/:id/content", async (c) => {
    const { db, orgId } = c.var;
    const attachment = await getAttachment(db, orgId, c.req.param("id"));

    // Images, PDF, video and audio open in the browser; everything else (HTML, SVG, …) downloads.
    // The file is served from R2's own domain, never from ours, so it can't run in our origin.
    const forceDownload = c.req.query("download") === "1";
    const inline = !forceDownload && previewKind(attachment.contentType) !== "file";
    const url = await signDownload(attachment.r2Key, {
      contentType: attachment.contentType,
      contentDisposition: contentDisposition(inline ? "inline" : "attachment", attachment.fileName),
      cacheControl: "private, max-age=3600",
    });
    // The signed URL stays the same for a while (see signDownload), so a short cache is safe.
    c.header("Cache-Control", "private, max-age=300");
    return c.redirect(url, 302);
  })
  .delete("/:id", async (c) => {
    const { db, orgId, user, role } = c.var;
    const attachment = await getAttachment(db, orgId, c.req.param("id"));
    if (attachment.uploadedBy !== user.id && !isAdmin(role)) {
      throw forbidden("Only the uploader or an admin can delete this.");
    }
    const now = Date.now();
    // The row is soft-deleted (history still names the file); the file itself is removed from R2.
    await db.transaction(async (tx) => {
      await tx
        .update(attachments)
        .set({ deletedAt: now })
        .where(and(eq(attachments.id, attachment.id), eq(attachments.organizationId, orgId)));
      await tx
        .update(tickets)
        .set({
          attachmentCount: sql`greatest(${tickets.attachmentCount} - 1, 0)`,
          updatedAt: now,
        })
        .where(and(eq(tickets.id, attachment.ticketId), eq(tickets.organizationId, orgId)));
      await logActivity(
        tx,
        [
          {
            orgId,
            ticketId: attachment.ticketId,
            actorId: user.id,
            action: "attachment_deleted",
            oldValue: { id: attachment.id, fileName: attachment.fileName },
          },
        ],
        now,
      );
    });
    try {
      await deleteFile(attachment.r2Key);
    } catch (err) {
      // The attachment is already gone for everyone; a leftover object is only storage.
      console.error(`Could not delete ${attachment.r2Key} from R2`, err);
    }
    return c.json({ ok: true as const });
  });
