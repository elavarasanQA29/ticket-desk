import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { updateMeBodySchema, type MeResponse } from "@shared/schemas";
import { organization } from "../db/schema";
import { notFound } from "../lib/errors";
import { requireSession } from "../lib/session";
import { parseJson } from "../lib/validate";
import type { AppEnv } from "../types";
import { loadStatusNames } from "./settings";

export const meRoutes = new Hono<AppEnv>()
  .use(requireSession)
  .get("/", async (c) => {
    const org = await c.var.db.query.organization.findFirst({
      where: eq(organization.id, c.var.orgId),
    });
    if (!org) throw notFound("Workspace not found.");
    const { user } = c.var;
    const body: MeResponse = {
      user: { id: user.id, name: user.name, email: user.email, image: user.image ?? null },
      defaultTicketType: user.defaultTicketType,
      organization: { id: org.id, name: org.name, slug: org.slug },
      role: c.var.role,
      statusNames: await loadStatusNames(c.var.db, c.var.orgId),
    };
    return c.json(body);
  })
  .patch("/", async (c) => {
    const input = await parseJson(c, updateMeBodySchema);
    // Through Better Auth so its session cookie cache stays in sync with the user row.
    await c.var.auth.api.updateUser({
      headers: c.req.raw.headers,
      body: {
        ...(input.defaultTicketType !== undefined && { defaultTicketType: input.defaultTicketType }),
        ...(input.name !== undefined && { name: input.name }),
        ...(input.image !== undefined && { image: input.image }),
      },
    });
    return c.json({ ok: true as const });
  });
