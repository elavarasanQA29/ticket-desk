import { and, eq } from "drizzle-orm";
import type { BoardResponse, MoveTicketResponse, TicketDetail } from "@shared/schemas";
import { activity, projects, tickets } from "../../src/server/db/schema";
import {
  createLabel,
  createProject,
  createTicket,
  db,
  expect,
  json,
  test,
} from "../support/fixtures";

test("rejects outside images and keeps older descriptions editable", async ({ createWorld }) => {
  const w = await createWorld();
  const ticket = await createTicket(w.member, w.projectId);
  const text = { type: "paragraph", content: [{ type: "text", text: "Keep this note" }] };
  const localImage = {
    type: "image",
    attrs: { src: `/api/attachments/${crypto.randomUUID()}/content` },
  };
  const outsideImage = { type: "image", attrs: { src: "https://example.invalid/image.png" } };
  const description = { type: "doc", content: [text, localImage, outsideImage] };

  const created = await w.member.api.post(`/api/projects/${w.projectId}/tickets`, {
    data: { title: "External image", descriptionJson: description },
  });
  expect(created.status()).toBe(400);
  const updated = await w.member.api.patch(`/api/tickets/${ticket.id}`, {
    data: { descriptionJson: description },
  });
  expect(updated.status()).toBe(400);

  // Simulate a description saved before the API checked image sources.
  await db
    .update(tickets)
    .set({ descriptionJson: JSON.stringify(description) })
    .where(eq(tickets.id, ticket.id));

  const response = await w.member.api.get(`/api/tickets/${ticket.key}`);
  expect(response.status()).toBe(200);
  const detail = await json<TicketDetail>(response);
  expect(detail.descriptionJson).toEqual({
    type: "doc",
    content: [text, localImage, { type: "paragraph" }],
  });

  const saved = await w.member.api.patch(`/api/tickets/${ticket.id}`, {
    data: { descriptionJson: { type: "doc", content: [text, localImage] } },
  });
  expect(saved.status()).toBe(200);
  expect((await json<TicketDetail>(saved)).descriptionJson).toEqual({
    type: "doc",
    content: [text, localImage],
  });
});

test("filters the board by my ticket relationships and selected assignees", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const assigned = await createTicket(w.owner, w.projectId, { assigneeId: w.member.id });
  const reported = await createTicket(w.member, w.projectId);
  const teammate = await createTicket(w.owner, w.projectId, { assigneeId: w.admin.id });
  await createTicket(w.owner, w.projectId);

  const path = `/api/projects/${w.projectId}/board`;
  const related = await json<BoardResponse>(await w.member.api.get(`${path}?relatedToMe=1`));
  expect(related.columns.todo.map((t) => t.id)).toEqual([assigned.id, reported.id]);

  const combined = await json<BoardResponse>(
    await w.member.api.get(`${path}?relatedToMe=1&assignee=${w.admin.id}`),
  );
  expect(combined.columns.todo.map((t) => t.id)).toEqual([assigned.id, reported.id, teammate.id]);

  const assigneeOnly = await json<BoardResponse>(await w.member.api.get(`${path}?assignee=me`));
  expect(assigneeOnly.columns.todo.map((t) => t.id)).toEqual([assigned.id]);
});

test.describe("ticket number allocation", () => {
  test("gives parallel creates unique, consecutive numbers", async ({ createWorld }) => {
    const w = await createWorld();
    const created = await Promise.all(
      Array.from({ length: 15 }, (_, i) => createTicket(w.member, w.projectId, { title: `T${i}` })),
    );
    const numbers = created.map((t) => t.number).sort((a, b) => a - b);
    expect(numbers).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
    expect(new Set(created.map((t) => t.key)).size).toBe(15);

    const project = await db.query.projects.findFirst({ where: eq(projects.id, w.projectId) });
    expect(project?.ticketCounter).toBe(15);
  });

  test("never reuses a number after a delete", async ({ createWorld }) => {
    const w = await createWorld();
    const first = await createTicket(w.owner, w.projectId);
    expect((await w.owner.api.delete(`/api/tickets/${first.id}`)).status()).toBe(200);
    const second = await createTicket(w.owner, w.projectId);
    expect(second.number).toBe(2);
  });
});

test.describe("ranks via the move endpoint", () => {
  test("re-balances a column when neighbour ranks collide", async ({ createWorld }) => {
    const w = await createWorld();
    const a = await createTicket(w.owner, w.projectId, { title: "A" });
    const b = await createTicket(w.owner, w.projectId, { title: "B" });
    const c = await createTicket(w.owner, w.projectId, { title: "C", status: "in_progress" });
    // Simulate two cards that ended up with the same rank.
    await db.update(tickets).set({ rank: a.rank }).where(eq(tickets.id, b.id));

    const res = await w.owner.api.post(`/api/tickets/${c.id}/move`, {
      data: { status: "todo", beforeRank: a.rank, afterRank: a.rank },
    });
    expect(res.status()).toBe(200);
    const moved = await json<MoveTicketResponse>(res);
    expect(moved.rebalanced).not.toBeNull();
    expect(moved.rebalanced?.map((r) => r.id)).toEqual([a.id, b.id, c.id]);

    const board = await json<BoardResponse>(
      await w.owner.api.get(`/api/projects/${w.projectId}/board`),
    );
    expect(board.columns.todo.map((t) => t.id)).toEqual([a.id, b.id, c.id]);
    const ranks = board.columns.todo.map((t) => t.rank);
    expect(new Set(ranks).size).toBe(3);
    expect([...ranks].sort()).toEqual(ranks);
  });

  test("moves between neighbours, logs the status change and sets completed_at", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const a = await createTicket(w.owner, w.projectId, { title: "A", status: "done" });
    const b = await createTicket(w.owner, w.projectId, { title: "B", status: "done" });
    const c = await createTicket(w.owner, w.projectId, { title: "C" });

    const res = await w.member.api.post(`/api/tickets/${c.id}/move`, {
      data: { status: "done", beforeRank: a.rank, afterRank: b.rank },
    });
    const moved = await json<MoveTicketResponse>(res);
    expect(moved.rebalanced).toBeNull();
    expect(moved.rank > a.rank && moved.rank < b.rank).toBe(true);

    const row = await db.query.tickets.findFirst({ where: eq(tickets.id, c.id) });
    expect(row?.completedAt).not.toBeNull();
    const log = await db
      .select()
      .from(activity)
      .where(and(eq(activity.ticketId, c.id), eq(activity.field, "status")));
    expect(log).toHaveLength(1);
    expect(log[0]?.oldValue).toBe('"todo"');
    expect(log[0]?.newValue).toBe('"done"');
  });
});

test.describe("move without neighbours", () => {
  test("puts the card at the bottom of the target column", async ({ createWorld }) => {
    const w = await createWorld();
    const a = await createTicket(w.owner, w.projectId, { title: "A", status: "in_review" });
    const b = await createTicket(w.owner, w.projectId, { title: "B", status: "in_review" });
    const c = await createTicket(w.owner, w.projectId, { title: "C" });
    await w.owner.api.post(`/api/tickets/${c.id}/move`, {
      data: { status: "in_review", beforeRank: null, afterRank: null },
    });
    const board = await json<BoardResponse>(
      await w.owner.api.get(`/api/projects/${w.projectId}/board`),
    );
    expect(board.columns.in_review.map((t) => t.id)).toEqual([a.id, b.id, c.id]);
  });
});

test.describe("permissions", () => {
  test("rejects anonymous requests with 401", async ({ createWorld, anon }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const res = await anon.patch(`/api/tickets/${t.id}`, { data: { title: "x" } });
    expect(res.status()).toBe(401);
    expect(await json<unknown>(res)).toMatchObject({ error: { code: "UNAUTHENTICATED" } });
  });

  test("lets any member edit any ticket and logs one activity row per changed field", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const label = await createLabel(w.orgId, w.projectId);
    const t = await createTicket(w.owner, w.projectId);
    const res = await w.member.api.patch(`/api/tickets/${t.id}`, {
      data: { title: "New title", priority: "urgent", assigneeId: w.member.id, labelIds: [label] },
    });
    expect(res.status()).toBe(200);
    const detail = await json<TicketDetail>(res);
    expect(detail.title).toBe("New title");
    expect(detail.assignee?.id).toBe(w.member.id);
    expect(detail.assignedBy?.id).toBe(w.member.id);
    expect(detail.labels.map((l) => l.id)).toEqual([label]);

    const fields = (
      await db
        .select()
        .from(activity)
        .where(and(eq(activity.ticketId, t.id), eq(activity.action, "updated")))
    )
      .map((a) => a.field)
      .sort();
    expect(fields).toEqual(["assignee", "labels", "priority", "title"]);
  });

  test("only lets admins change the reporter", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    const asMember = await w.member.api.patch(`/api/tickets/${t.id}`, {
      data: { reporterId: w.owner.id },
    });
    expect(asMember.status()).toBe(403);
    const asAdmin = await w.admin.api.patch(`/api/tickets/${t.id}`, {
      data: { reporterId: w.owner.id },
    });
    expect(asAdmin.status()).toBe(200);
    expect((await json<TicketDetail>(asAdmin)).reporter.id).toBe(w.owner.id);
  });

  test("lets only the creator or an admin delete and restore", async ({ createWorld }) => {
    const w = await createWorld();
    const ownersTicket = await createTicket(w.owner, w.projectId);
    const deletePath = `/api/tickets/${ownersTicket.id}`;
    const restorePath = `/api/tickets/${ownersTicket.id}/restore`;

    expect((await w.member.api.delete(deletePath)).status()).toBe(403);
    expect((await w.admin.api.delete(deletePath)).status()).toBe(200);
    expect((await w.member.api.post(restorePath)).status()).toBe(403);
    expect((await w.owner.api.post(restorePath)).status()).toBe(200);

    const membersTicket = await createTicket(w.member, w.projectId);
    expect((await w.member.api.delete(`/api/tickets/${membersTicket.id}`)).status()).toBe(200);
    expect((await w.member.api.get(`/api/tickets/${membersTicket.key}`)).status()).toBe(404);
  });

  test("soft-deletes subtasks with their parent and restores them together", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const parent = await createTicket(w.owner, w.projectId, { title: "Parent" });
    const sub = await createTicket(w.owner, w.projectId, { title: "Sub", parentId: parent.id });
    expect(sub.type).toBe("subtask");

    await w.owner.api.delete(`/api/tickets/${parent.id}`);
    const deleted = await db.query.tickets.findFirst({ where: eq(tickets.id, sub.id) });
    expect(deleted?.deletedAt).not.toBeNull();

    const restored = await w.owner.api.post(`/api/tickets/${parent.id}/restore`);
    expect((await json<TicketDetail>(restored)).subtaskList.map((s) => s.id)).toEqual([sub.id]);
  });

  test("only lets admins create projects", async ({ createWorld }) => {
    const w = await createWorld();
    const data = { key: "QA", name: "Quality" };
    expect((await w.member.api.post("/api/projects", { data })).status()).toBe(403);
    expect((await w.admin.api.post("/api/projects", { data })).status()).toBe(201);
    expect((await w.admin.api.post("/api/projects", { data })).status()).toBe(409);
  });
});

test.describe("organization scoping", () => {
  test("hides another organization's tickets, projects and labels (404)", async ({
    createWorld,
  }) => {
    const a = await createWorld("Alpha");
    const b = await createWorld("Beta");
    const ticketA = await createTicket(a.owner, a.projectId, { title: "Secret" });
    const labelA = await createLabel(a.orgId, a.projectId);
    const asB = b.owner.api;

    // Org B also has a project called WEB: WEB-1 must resolve to B's own ticket space only.
    expect((await asB.get(`/api/tickets/${ticketA.key}`)).status()).toBe(404);
    expect((await asB.patch(`/api/tickets/${ticketA.id}`, { data: { title: "x" } })).status()).toBe(
      404,
    );
    expect((await asB.delete(`/api/tickets/${ticketA.id}`)).status()).toBe(404);
    expect(
      (
        await asB.post(`/api/tickets/${ticketA.id}/move`, {
          data: { status: "done", beforeRank: null, afterRank: null },
        })
      ).status(),
    ).toBe(404);
    expect((await asB.get(`/api/projects/${a.projectId}/board?relatedToMe=1`)).status()).toBe(404);
    expect((await asB.get(`/api/projects/${a.projectId}/labels`)).status()).toBe(404);
    expect(
      (await asB.post(`/api/projects/${a.projectId}/tickets`, { data: { title: "x" } })).status(),
    ).toBe(404);

    // Ids from org A can't be attached to org B tickets either.
    const ticketB = await asB.post(`/api/projects/${b.projectId}/tickets`, {
      data: { title: "Mine", labelIds: [labelA] },
    });
    expect(ticketB.status()).toBe(404);
    const assignOutsider = await asB.post(`/api/projects/${b.projectId}/tickets`, {
      data: { title: "Mine", assigneeId: a.member.id },
    });
    expect(assignOutsider.status()).toBe(404);

    // Search and My work never leak org A's tickets.
    const search = await json<unknown[]>(await asB.get("/api/search?q=Secret"));
    expect(search).toEqual([]);
    const ownSearch = await json<{ key: string }[]>(await a.owner.api.get("/api/search?q=Secret"));
    expect(ownSearch.map((r) => r.key)).toEqual([ticketA.key]);
  });

  test("scopes ticket keys to the organization even when project keys match", async ({
    createWorld,
  }) => {
    const a = await createWorld("Alpha");
    const b = await createWorld("Beta");
    await createTicket(a.owner, a.projectId, { title: "Alpha one" });
    await createTicket(b.owner, b.projectId, { title: "Beta one" });

    const res = await b.owner.api.get("/api/tickets/web-1");
    expect(res.status()).toBe(200);
    expect((await json<TicketDetail>(res)).title).toBe("Beta one");
  });

  test("archived projects drop out of the list", async ({ createWorld }) => {
    const w = await createWorld();
    const other = await createProject(w.orgId, w.owner.id, "OPS");
    await w.admin.api.patch(`/api/projects/${other}`, { data: { archived: true } });
    const list = await json<{ projects: { key: string }[] }>(
      await w.member.api.get("/api/projects"),
    );
    expect(list.projects.map((p) => p.key)).toEqual(["WEB"]);
  });

  test("admins list archived projects with ?archived=1 and can restore them", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const other = await createProject(w.orgId, w.owner.id, "OPS");
    await w.admin.api.patch(`/api/projects/${other}`, { data: { archived: true } });

    expect((await w.member.api.get("/api/projects?archived=1")).status()).toBe(403);
    const archived = await json<{ projects: { key: string }[] }>(
      await w.admin.api.get("/api/projects?archived=1"),
    );
    expect(archived.projects.map((p) => p.key)).toEqual(["OPS"]);

    await w.admin.api.patch(`/api/projects/${other}`, { data: { archived: false } });
    const list = await json<{ projects: { key: string }[] }>(
      await w.member.api.get("/api/projects"),
    );
    expect(list.projects.map((p) => p.key)).toEqual(["OPS", "WEB"]);
  });
});
