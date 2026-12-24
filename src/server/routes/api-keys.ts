import { and, desc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { createApiKeyBodySchema } from "@shared/schemas";
import { apiKeys, user } from "../db/schema";
import { generateApiKey, hashApiKey } from "../lib/api-keys";
import { notFound } from "../lib/errors";
import { isAdmin } from "../lib/permissions";
import { requireRole, requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";

const metadata = {
  id: apiKeys.id,
  name: apiKeys.name,
  bugWorkflow: apiKeys.bugWorkflow,
  createdAt: apiKeys.createdAt,
  lastUsedAt: apiKeys.lastUsedAt,
};
const keyIdSchema = z.uuid();
const newestFirst = [desc(apiKeys.createdAt), desc(apiKeys.id)] as const;

/**
 * Mounted at /api/api-keys. Every member manages their own keys (Profile → API keys).
 * Admins and the owner also list and revoke every key in the organization (Settings → API Keys).
 */
export const apiKeyRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/", async (c) => {
    const { db, orgId, user: me } = c.var;
    const keys = await db
      .select(metadata)
      .from(apiKeys)
      .where(
        and(
          eq(apiKeys.organizationId, orgId),
          eq(apiKeys.userId, me.id),
          isNull(apiKeys.revokedAt),
        ),
      )
      .orderBy(...newestFirst);
    return c.json({ keys });
  })
  .get("/all", requireRole("admin"), async (c) => {
    const { db, orgId } = c.var;
    const keys = await db
      .select({
        ...metadata,
        owner: { id: user.id, name: user.name, email: user.email, image: user.image },
      })
      .from(apiKeys)
      .innerJoin(user, eq(user.id, apiKeys.userId))
      .where(and(eq(apiKeys.organizationId, orgId), isNull(apiKeys.revokedAt)))
      .orderBy(...newestFirst);
    return c.json({ keys });
  })
  .post("/", async (c) => {
    const { name, bugWorkflow } = await parseJson(c, createApiKeyBodySchema);
    const { db, orgId, user: me } = c.var;
    const key = generateApiKey(orgId);
    const apiKey = {
      id: crypto.randomUUID(),
      name,
      bugWorkflow,
      createdAt: Date.now(),
      lastUsedAt: null,
    };
    await db.insert(apiKeys).values({
      ...apiKey,
      organizationId: orgId,
      userId: me.id,
      keyHash: await hashApiKey(key),
    });
    // The only response that ever contains the raw key.
    return c.json({ apiKey, key }, 201);
  })
  .delete("/:id", async (c) => {
    const id = keyIdSchema.safeParse(c.req.param("id"));
    if (!id.success) throw notFound("API key not found.");
    const { db, orgId, user: me, role } = c.var;
    const [key] = await db
      .update(apiKeys)
      .set({ revokedAt: Date.now() })
      .where(
        and(
          eq(apiKeys.id, id.data),
          eq(apiKeys.organizationId, orgId),
          isNull(apiKeys.revokedAt),
          // Members revoke only their own keys; someone else's key looks like it doesn't exist.
          isAdmin(role) ? undefined : eq(apiKeys.userId, me.id),
        ),
      )
      .returning({ id: apiKeys.id });
    if (!key) throw notFound("API key not found.");
    return c.json({ ok: true });
  });
