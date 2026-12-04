import { and, eq } from "drizzle-orm";
import { dashboardResponseSchema, dashboardTicketsResponseSchema } from "@shared/schemas";
import { activity, projects, tickets } from "../../src/server/db/schema";
import { createProject, createTicket, db, expect, test } from "../support/fixtures";

test("counts updated tickets once, with newest activity first and half-open date boundaries", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const first = await createTicket(w.owner, w.projectId);
  const secondProject = await createProject(w.orgId, w.owner.id, "OPS");
  const second = await createTicket(w.member, secondProject);
  const outside = await createTicket(w.member, w.projectId);
  const moved = await w.admin.api.post(`/api/tickets/${first.id}/move`, {
    data: { status: "in_review", beforeRank: null, afterRank: null },
  });
  expect(moved.ok()).toBe(true);

  for (const [ticket, time] of [
    [first, 100],
    [second, 150],
    [outside, 200],
  ] as const) {
    await db.update(tickets).set({ updatedAt: time }).where(eq(tickets.id, ticket.id));
    await db.update(activity).set({ createdAt: time }).where(eq(activity.ticketId, ticket.id));
  }
  await db
    .update(activity)
    .set({ createdAt: 175 })
    .where(and(eq(activity.ticketId, first.id), eq(activity.field, "status")));

  const response = await w.member.api.get("/api/dashboard?start=100&end=200");
  expect(response.status()).toBe(200);
  const body = dashboardResponseSchema.parse(await response.json());
  expect(body.counts).toEqual({ todo: 1, in_progress: 0, in_review: 1, done: 0 });
  expect(body.activity.map((item) => item.ticketKey)).toEqual([first.key, second.key, first.key]);
  expect(body.activity[0]).toMatchObject({
    action: "updated",
    field: "status",
    newStatus: "in_review",
    actorName: "admin",
    ticketTitle: first.title,
    createdAt: 175,
  });
});

test("hides deleted tickets, archived projects and other organizations", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const other = await createWorld();
  await createTicket(other.owner, other.projectId, { priority: "urgent" });
  const deleted = await createTicket(w.owner, w.projectId, { priority: "urgent" });
  expect((await w.owner.api.delete(`/api/tickets/${deleted.id}`)).ok()).toBe(true);
  const archived = await createProject(w.orgId, w.owner.id, "OLD");
  await createTicket(w.owner, archived, { priority: "urgent" });
  await db.update(projects).set({ archivedAt: Date.now() }).where(eq(projects.id, archived));

  const response = await w.member.api.get(`/api/dashboard?start=0&end=${Date.now() + 1}`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({
    counts: { todo: 0, in_progress: 0, in_review: 0, done: 0 },
    activity: [],
  });
  for (const view of ["all", "urgent"]) {
    const list = await w.member.api.get(`/api/dashboard/tickets?view=${view}`);
    expect(list.status()).toBe(200);
    expect(await list.json()).toEqual({ tickets: [], hasMore: false });
  }
});

test("a member can page through all team tickets and see the five latest open urgent ones", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const secondProject = await createProject(w.orgId, w.owner.id, "OPS");
  const teammate = await createTicket(w.admin, secondProject, {
    title: "Investigate outage",
    assigneeId: w.admin.id,
    priority: "urgent",
  });
  // Keep the teammate's ticket older than the dated dashboard ranges and every other row.
  await db.update(tickets).set({ updatedAt: 1 }).where(eq(tickets.id, teammate.id));
  await db.insert(tickets).values(
    Array.from({ length: 25 }, (_, i) => ({
      id: crypto.randomUUID(),
      organizationId: w.orgId,
      projectId: w.projectId,
      number: i + 1,
      type: "task" as const,
      title: `Backlog ticket ${i + 1}`,
      status: i === 24 ? ("done" as const) : ("todo" as const),
      priority: i > 18 ? ("urgent" as const) : ("high" as const),
      createdBy: w.owner.id,
      reporterId: w.owner.id,
      rank: "a0",
      createdAt: 1,
      updatedAt: i + 2,
    })),
  );

  const first = await w.member.api.get("/api/dashboard/tickets");
  expect(first.status()).toBe(200);
  const pageOne = dashboardTicketsResponseSchema.parse(await first.json());
  expect(pageOne.hasMore).toBe(true);
  expect(pageOne.tickets).toHaveLength(25);
  expect(pageOne.tickets[0]).toMatchObject({ key: "WEB-25", status: "done", assigneeName: null });

  const second = await w.member.api.get("/api/dashboard/tickets?page=2");
  expect(second.status()).toBe(200);
  const pageTwo = dashboardTicketsResponseSchema.parse(await second.json());
  expect(pageTwo.hasMore).toBe(false);
  expect(pageTwo.tickets).toMatchObject([{ key: teammate.key, assigneeName: "admin" }]);

  const response = await w.member.api.get("/api/dashboard/tickets?view=urgent");
  expect(response.status()).toBe(200);
  const urgent = dashboardTicketsResponseSchema.parse(await response.json());
  expect(urgent.hasMore).toBe(false);
  expect(urgent.tickets.map((ticket) => ticket.key)).toEqual([
    "WEB-24",
    "WEB-23",
    "WEB-22",
    "WEB-21",
    "WEB-20",
  ]);
});

test("requires a session and a valid date range", async ({ createWorld, anon }) => {
  const w = await createWorld();
  expect((await anon.get("/api/dashboard?start=0&end=100")).status()).toBe(401);
  expect((await anon.get("/api/dashboard/tickets")).status()).toBe(401);
  for (const query of ["", "start=x&end=100", "start=10&end=10", "start=20&end=10"]) {
    const response = await w.member.api.get(`/api/dashboard?${query}`);
    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION" } });
  }
  for (const query of ["page=0", "page=1.5", "view=mine"]) {
    const response = await w.member.api.get(`/api/dashboard/tickets?${query}`);
    expect(response.status()).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "VALIDATION" } });
  }
});
