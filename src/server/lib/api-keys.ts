import { and, eq, exists, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { apiKeys, member, user } from "../db/schema";
import { HttpError } from "./errors";

const WINDOW_MS = 60_000;
const REQUEST_LIMIT = 30;
/** `tdk_<org-id>.<32 random chars>`; group 1 is the whole key, group 2 the org id. */
const BEARER = /^Bearer (tdk_([A-Za-z0-9_-]{1,64})\.[A-Za-z0-9_-]{32})$/i;

export function generateApiKey(orgId: string) {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const secret = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");
  return `tdk_${orgId}.${secret}`;
}

export async function hashApiKey(key: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Not banned, or the ban has expired. */
export function activeUser(now: number) {
  return or(isNull(user.banned), eq(user.banned, false), lte(user.banExpires, new Date(now)));
}

const invalidKey = () => new HttpError(401, "INVALID_API_KEY", "Invalid API key.");

/**
 * Check the `Authorization` header and count the request against the key's rate window.
 * Throws 401 for a missing, wrong or revoked key, or one whose owner is no longer an active
 * member of the organization. Returns `{ retryAfter }` (seconds) when the key used up its window.
 */
export async function authenticateApiKey(db: Db, authorization: string | undefined) {
  const [, key, orgId] = BEARER.exec(authorization ?? "") ?? [];
  if (!key || !orgId) throw invalidKey();

  const keyHash = await hashApiKey(key);
  const now = Date.now();
  const scope = and(
    eq(apiKeys.organizationId, orgId),
    eq(apiKeys.keyHash, keyHash),
    isNull(apiKeys.revokedAt),
    exists(
      db
        .select({ id: member.id })
        .from(member)
        .innerJoin(user, eq(user.id, member.userId))
        .where(
          and(eq(member.organizationId, orgId), eq(member.userId, apiKeys.userId), activeUser(now)),
        ),
    ),
  );
  const newWindow = or(
    isNull(apiKeys.rateWindowStartedAt),
    lte(apiKeys.rateWindowStartedAt, now - WINDOW_MS),
  );
  // Qualify and consume a request in one UPDATE so concurrent requests share the same limit.
  const [allowed] = await db
    .update(apiKeys)
    .set({
      rateWindowStartedAt: sql`CASE WHEN ${newWindow} THEN ${now}::bigint ELSE ${apiKeys.rateWindowStartedAt} END`,
      rateRequestCount: sql`CASE WHEN ${newWindow} THEN 1 ELSE ${apiKeys.rateRequestCount} + 1 END`,
      lastUsedAt: sql`greatest(${apiKeys.lastUsedAt}, ${now}::bigint)`,
    })
    .where(and(scope, or(newWindow, sql`${apiKeys.rateRequestCount} < ${REQUEST_LIMIT}`)))
    .returning({
      id: apiKeys.id,
      name: apiKeys.name,
      userId: apiKeys.userId,
      bugWorkflow: apiKeys.bugWorkflow,
    });
  if (allowed) return { orgId, ...allowed };

  const [limited] = await db
    .select({ startedAt: apiKeys.rateWindowStartedAt })
    .from(apiKeys)
    .where(scope)
    .limit(1);
  if (!limited) throw invalidKey();

  const retryAfter = Math.max(
    1,
    Math.ceil(((limited.startedAt ?? now) + WINDOW_MS - Date.now()) / 1000),
  );
  return { retryAfter };
}
