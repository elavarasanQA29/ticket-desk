/**
 * Playwright fixtures and helpers.
 *
 * - `db`: Drizzle client for the test database (DATABASE_URL from .env.test, loaded by
 *   playwright.config.ts). The e2e server (`npm run test:server`) uses the same database.
 * - Each TestUser has its own APIRequestContext that holds that user's session cookie,
 *   so `w.member.api.patch(...)` is a request made as the member. `anon` has no session.
 * - Every test creates its own organization(s), so tests can run in parallel.
 */
import { test as base, type APIRequestContext, type APIResponse } from "@playwright/test";
import { hashPassword } from "better-auth/crypto";
import type { Role, TicketDetail } from "@shared/schemas";
import { createDb } from "../../src/server/db/client";
import * as schema from "../../src/server/db/schema";
import { deleteOrgFiles } from "./r2";

export const PASSWORD = "test-password-123";
/** Hashing is slow on purpose, so every test user shares one hash of PASSWORD. */
const passwordHash = hashPassword(PASSWORD);

const TEST_DATABASE_URL = process.env.DATABASE_URL;
if (!TEST_DATABASE_URL) throw new Error("Set DATABASE_URL in .env.test (see .env.example).");
export const db = createDb(TEST_DATABASE_URL);

export type TestUser = { id: string; email: string; orgId: string; api: APIRequestContext };
export type World = Awaited<ReturnType<typeof createWorldFor>>;

export function json<T>(response: APIResponse): Promise<T> {
  return response.json() as Promise<T>;
}

export async function createOrg(name = "Org") {
  const id = crypto.randomUUID();
  await db.insert(schema.organization).values({
    id,
    name,
    slug: `${name.toLowerCase()}-${id}`,
    createdAt: new Date(),
  });
  return id;
}

export async function createProject(orgId: string, createdBy: string, key = "WEB") {
  const id = crypto.randomUUID();
  await db
    .insert(schema.projects)
    .values({ id, organizationId: orgId, key, name: key, createdBy, createdAt: Date.now() });
  return id;
}

export async function createLabel(orgId: string, projectId: string, name = "backend") {
  const id = crypto.randomUUID();
  await db
    .insert(schema.labels)
    .values({ id, organizationId: orgId, projectId, name, color: "purple", createdAt: Date.now() });
  return id;
}

export async function createTicket(
  u: TestUser,
  projectId: string,
  body: Record<string, unknown> = {},
) {
  const res = await u.api.post(`/api/projects/${projectId}/tickets`, {
    data: { title: "A ticket", ...body },
  });
  if (res.status() !== 201) throw new Error(`create failed: ${res.status()} ${await res.text()}`);
  return json<TicketDetail>(res);
}

type NewContext = () => Promise<APIRequestContext>;

/** Insert a user who is a member of `orgId` with `role`, and log them in on a new context. */
async function createUserFor(newContext: NewContext, orgId: string, role: Role, name: string) {
  const id = crypto.randomUUID();
  const email = `${id}@test.example`;
  const now = new Date();
  await db
    .insert(schema.user)
    .values({ id, name, email, emailVerified: true, createdAt: now, updatedAt: now });
  await db.insert(schema.account).values({
    id: crypto.randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await passwordHash,
    createdAt: now,
    updatedAt: now,
  });
  await db
    .insert(schema.member)
    .values({ id: crypto.randomUUID(), organizationId: orgId, userId: id, role, createdAt: now });

  const api = await newContext();
  const res = await api.post("/api/auth/sign-in/email", { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`sign-in failed: ${res.status()} ${await res.text()}`);
  return { id, email, orgId, api } satisfies TestUser;
}

/** An org with an owner, an admin, a member and project WEB. */
async function createWorldFor(newContext: NewContext, name: string) {
  const orgId = await createOrg(name);
  const owner = await createUserFor(newContext, orgId, "owner", "owner");
  const admin = await createUserFor(newContext, orgId, "admin", "admin");
  const memberUser = await createUserFor(newContext, orgId, "member", "member");
  const projectId = await createProject(orgId, owner.id);
  return { orgId, owner, admin, member: memberUser, projectId };
}

type Fixtures = {
  /** A new APIRequestContext (closed after the test). Better Auth needs the Origin header. */
  newContext: NewContext;
  /** Requests with no session. */
  anon: APIRequestContext;
  createUser: (orgId: string, role: Role, name?: string) => Promise<TestUser>;
  createWorld: (name?: string) => Promise<World>;
};

export const test = base.extend<Fixtures>({
  newContext: async ({ playwright, baseURL }, use) => {
    const contexts: APIRequestContext[] = [];
    await use(async () => {
      const ctx = await playwright.request.newContext({
        baseURL,
        extraHTTPHeaders: { Origin: baseURL ?? "" },
      });
      contexts.push(ctx);
      return ctx;
    });
    await Promise.all(contexts.map((c) => c.dispose()));
  },
  anon: async ({ newContext }, use) => {
    await use(await newContext());
  },
  createUser: async ({ newContext }, use) => {
    await use((orgId, role, name = role) => createUserFor(newContext, orgId, role, name));
  },
  createWorld: async ({ newContext }, use) => {
    const orgIds: string[] = [];
    await use(async (name = "Org") => {
      const world = await createWorldFor(newContext, name);
      orgIds.push(world.orgId);
      return world;
    });
    // Files the test uploaded live in the shared bucket: remove them.
    await Promise.all(orgIds.map(deleteOrgFiles));
  },
});

export { expect } from "@playwright/test";
