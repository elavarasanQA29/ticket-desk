/**
 * Evidence (screenshots, screen recordings) on a Bug logged through POST /api/v1/tickets.
 * Same two steps as the browser (routes/attachments.ts), but:
 * - authenticated by the bearer key, with the same rate limit;
 * - only the exact key that created the ticket may add files (any other ticket is 404);
 * - only PNG, JPEG, WebP, WebM and MP4, and the stored bytes must match the type;
 * - completing the same upload again returns 200 with the attachment already recorded.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import { BUG_EVIDENCE_TYPES, MAX_ATTACHMENT_BYTES } from "@shared/attachments";
import {
  completeBugUploadBodySchema,
  startUploadBodySchema,
  type BugAttachmentResponse,
  type StartUploadResponse,
} from "@shared/schemas";
import type { Db } from "../db/client";
import { activity, attachments, projects, tickets } from "../db/schema";
import { logActivity } from "../lib/activity";
import { authenticateApiKey } from "../lib/api-keys";
import { errorJson, HttpError, notFound } from "../lib/errors";
import { deleteFile, headFile, readFileStart, signUpload } from "../lib/files";
import { invalid, parseTicketKey } from "../lib/permissions";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";
import { cleanContentType, cleanFileName, safeKeyName, tooLarge } from "./attachments";

type ApiKey = { orgId: string; id: string; userId: string };

const unsupported = () =>
  new HttpError(
    415,
    "UNSUPPORTED_FILE_TYPE",
    "Evidence must be a PNG, JPEG or WebP image, or a WebM or MP4 video.",
  );
const alreadyAttached = () =>
  new HttpError(409, "ALREADY_ATTACHED", "This upload is already attached.");

/**
 * Kept apart from browser uploads (`org/…/tickets/…/{uploadId}/…`), so neither route can complete
 * the other's upload. Only the creating key reaches the ticket, so only it reaches this path. The
 * key's record id stays out of the path, because the path is visible in the signed URL.
 */
const evidenceKey = (key: ApiKey, ticketId: string, uploadId: string, fileName: string) =>
  `org/${key.orgId}/tickets/${ticketId}/api/${uploadId}/${safeKeyName(cleanFileName(fileName))}`;

/**
 * Id of the alive ticket `ticketKey` on an active board that this exact key created (its
 * "created" history row names the key). Anything else is 404, so nothing about it is revealed.
 */
async function evidenceTicketId(db: Db, key: ApiKey, ticketKey: string): Promise<string> {
  const parsed = parseTicketKey(ticketKey);
  if (!parsed) throw notFound("Ticket not found.");
  const [row] = await db
    .select({ id: tickets.id })
    .from(tickets)
    .innerJoin(projects, eq(projects.id, tickets.projectId))
    .innerJoin(activity, eq(activity.ticketId, tickets.id))
    .where(
      and(
        eq(tickets.organizationId, key.orgId),
        eq(projects.organizationId, key.orgId),
        eq(projects.key, parsed.projectKey),
        eq(tickets.number, parsed.number),
        isNull(tickets.deletedAt),
        isNull(projects.archivedAt),
        eq(tickets.createdBy, key.userId),
        eq(activity.organizationId, key.orgId),
        eq(activity.actorId, key.userId),
        eq(activity.action, "created"),
        sql`(${activity.newValue})::jsonb ->> 'apiKeyId' = ${key.id}`,
      ),
    )
    .limit(1);
  if (!row) throw notFound("Ticket not found.");
  return row.id;
}

/** Bytes needed to recognise every allowed type. */
const SNIFF_BYTES = 12;

/** The file starts with the signature of `type`. */
function looksLike(type: string, bytes: Uint8Array): boolean {
  const at = (offset: number, expected: number[]) =>
    expected.every((value, i) => bytes[offset + i] === value);
  const text = (offset: number, ascii: string) => at(offset, [...new TextEncoder().encode(ascii)]);
  switch (type) {
    case "image/png":
      return at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case "image/jpeg":
      return at(0, [0xff, 0xd8, 0xff]);
    case "image/webp":
      return text(0, "RIFF") && text(8, "WEBP");
    case "video/webm":
      return at(0, [0x1a, 0x45, 0xdf, 0xa3]);
    case "video/mp4":
      return text(4, "ftyp");
    default:
      return false;
  }
}

/**
 * The attachment this upload already became, if any (a retried or concurrent completion).
 * 409 when the id is taken by anything but this key's upload on this ticket, or was deleted.
 */
async function recorded(
  db: Db,
  key: ApiKey,
  ticketId: string,
  uploadId: string,
  r2Key: string,
): Promise<BugAttachmentResponse | null> {
  const row = await db.query.attachments.findFirst({
    where: and(eq(attachments.id, uploadId), eq(attachments.organizationId, key.orgId)),
    columns: { ticketId: true, r2Key: true, fileName: true, deletedAt: true },
  });
  if (!row) return null;
  if (row.ticketId !== ticketId || row.r2Key !== r2Key || row.deletedAt !== null) {
    throw alreadyAttached();
  }
  return { id: uploadId, fileName: row.fileName };
}

function rateLimited(c: Context<AppEnv>, retryAfter: string) {
  c.header("Retry-After", retryAfter);
  return errorJson(c, 429, "RATE_LIMITED", "Too many requests.");
}

/** Mounted at /api/v1/tickets/:key/attachments. */
export const bugAttachmentRoutes = new Hono<AppEnv>()
  .post("/uploads", async (c) => {
    const { db } = c.var;
    const key = await authenticateApiKey(db, c.req.header("Authorization"));
    if ("retryAfter" in key) return rateLimited(c, String(key.retryAfter));
    const input = await parseJson(c, startUploadBodySchema);
    const ticketId = await evidenceTicketId(db, key, c.req.param("key") ?? "");
    if (input.sizeBytes > MAX_ATTACHMENT_BYTES) throw tooLarge();
    if (input.sizeBytes === 0) throw invalid("That file is empty.");
    const contentType = cleanContentType(input.contentType);
    if (!BUG_EVIDENCE_TYPES.includes(contentType)) throw unsupported();

    const uploadId = crypto.randomUUID();
    const signed = await signUpload(
      evidenceKey(key, ticketId, uploadId, input.fileName),
      contentType,
      input.sizeBytes,
      { createOnly: true },
    );
    const body: StartUploadResponse = {
      uploadId,
      uploadUrl: signed.url,
      contentType,
      expiresAt: signed.expiresAt,
    };
    return c.json(body, 201);
  })
  .post("/", async (c) => {
    const { db } = c.var;
    const key = await authenticateApiKey(db, c.req.header("Authorization"));
    if ("retryAfter" in key) return rateLimited(c, String(key.retryAfter));
    const input = await parseJson(c, completeBugUploadBodySchema);
    const ticketId = await evidenceTicketId(db, key, c.req.param("key") ?? "");
    const { uploadId } = input;
    const r2Key = evidenceKey(key, ticketId, uploadId, input.fileName);

    const earlier = await recorded(db, key, ticketId, uploadId, r2Key);
    if (earlier) return c.json(earlier, 200);

    const object = await headFile(r2Key);
    if (!object) throw notFound("Upload not found. Try uploading the file again.");
    // The type R2 stored is the one the upload URL was signed for; the bytes must match it.
    const contentType = cleanContentType(object.contentType);
    const problem =
      object.sizeBytes === 0
        ? invalid("That file is empty.")
        : object.sizeBytes > MAX_ATTACHMENT_BYTES
          ? tooLarge()
          : !BUG_EVIDENCE_TYPES.includes(contentType) ||
              !looksLike(contentType, await readFileStart(r2Key, SNIFF_BYTES))
            ? unsupported()
            : null;
    if (problem) {
      await deleteFile(r2Key);
      throw problem;
    }

    const fileName = cleanFileName(input.fileName);
    const now = Date.now();
    const inserted = await db.transaction(async (tx) => {
      // A concurrent completion of the same upload inserts nothing and changes nothing.
      const [row] = await tx
        .insert(attachments)
        .values({
          id: uploadId,
          organizationId: key.orgId,
          ticketId,
          commentId: null,
          r2Key,
          fileName,
          contentType,
          sizeBytes: object.sizeBytes,
          width: null,
          height: null,
          uploadedBy: key.userId,
          createdAt: now,
        })
        .onConflictDoNothing({ target: attachments.id })
        .returning({ id: attachments.id });
      if (!row) return false;
      const [updated] = await tx
        .update(tickets)
        .set({ attachmentCount: sql`${tickets.attachmentCount} + 1`, updatedAt: now })
        .where(
          and(
            eq(tickets.id, ticketId),
            eq(tickets.organizationId, key.orgId),
            isNull(tickets.deletedAt),
          ),
        )
        .returning({ id: tickets.id });
      if (!updated) throw notFound("Ticket not found.");
      await logActivity(
        tx,
        [
          {
            orgId: key.orgId,
            ticketId,
            actorId: key.userId,
            action: "attached",
            newValue: { id: uploadId, fileName },
          },
        ],
        now,
      );
      return true;
    });
    if (!inserted) {
      const winner = await recorded(db, key, ticketId, uploadId, r2Key);
      if (winner) return c.json(winner, 200);
      throw alreadyAttached();
    }
    const body: BugAttachmentResponse = { id: uploadId, fileName };
    return c.json(body, 201);
  });
