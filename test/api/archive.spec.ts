import { eq } from "drizzle-orm";
import {
  ARCHIVE_PAGE_SIZE,
  type ArchiveResponse,
  type BoardResponse,
  type TicketDetail,
} from "@shared/schemas";
import { tickets } from "../../src/server/db/schema";
import {
  createProject,
  createTicket,
  db,
  expect,
  json,
  test,
  type World,
} from "../support/fixtures";

const DAY = 24 * 60 * 60 * 1000;

/** Mark a ticket Done, finished `days` ago (null = no finish time, like very old data). */
async function finishedDaysAgo(t: TicketDetail, days: number | null) {
  await db
    .update(tickets)
    .set({ status: "done", completedAt: days === null ? null : Date.now() - days * DAY })
    .where(eq(tickets.id, t.id));
}

const archive = async (w: World, query = "") =>
  json<ArchiveResponse>(
    await w.member.api.get(`/api/projects/${w.projectId}/archive${query ? `?${query}` : ""}`),
  );

const board = async (w: World) =>
  json<BoardResponse>(await w.member.api.get(`/api/projects/${w.projectId}/board`));

test.describe("archive of old Done tickets", () => {
  test("Done tickets older than 14 days leave the board and are listed in the archive", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const recent = await createTicket(w.owner, w.projectId, { title: "Recent" });
    const old = await createTicket(w.owner, w.projectId, { title: "Old" });
    const older = await createTicket(w.owner, w.projectId, { title: "Older" });
    const noTime = await createTicket(w.owner, w.projectId, { title: "No finish time" });
    const open = await createTicket(w.owner, w.projectId, { title: "Still open" });
    const deleted = await createTicket(w.owner, w.projectId, { title: "Deleted" });
    const subtask = await createTicket(w.owner, w.projectId, { title: "Sub", parentId: open.id });
    await finishedDaysAgo(recent, 13);
    await finishedDaysAgo(old, 15);
    await finishedDaysAgo(older, 40);
    await finishedDaysAgo(noTime, null);
    await finishedDaysAgo(deleted, 30);
    await finishedDaysAgo(subtask, 30);
    await db.update(tickets).set({ deletedAt: Date.now() }).where(eq(tickets.id, deleted.id));

    const b = await board(w);
    expect(b.columns.done.map((t) => t.id)).toEqual([recent.id]);
    expect(b.doneHiddenCount).toBe(3);

    // Newest finished first; no finish time last. Nothing open, recent, deleted or a subtask.
    const a = await archive(w);
    expect(a.tickets.map((t) => t.id)).toEqual([old.id, older.id, noTime.id]);
    expect(a.total).toBe(3);
    expect(a.nextOffset).toBeNull();
  });

  test("searches by title, description and key", async ({ createWorld }) => {
    const w = await createWorld();
    const login = await createTicket(w.owner, w.projectId, { title: "Fix login page" });
    const other = await createTicket(w.owner, w.projectId, {
      title: "Something else",
      descriptionJson: {
        type: "doc",
        content: [{ type: "paragraph", content: [{ type: "text", text: "export the report" }] }],
      },
    });
    await finishedDaysAgo(login, 20);
    await finishedDaysAgo(other, 20);

    expect((await archive(w, "q=LOGIN")).tickets.map((t) => t.id)).toEqual([login.id]);
    expect((await archive(w, "q=report")).tickets.map((t) => t.id)).toEqual([other.id]);
    expect((await archive(w, `q=${other.key}`)).tickets.map((t) => t.id)).toEqual([other.id]);
    const none = await archive(w, "q=nothing-matches");
    expect(none.tickets).toEqual([]);
    expect(none.total).toBe(0);
  });

  test("pages through more than one page", async ({ createWorld }) => {
    const w = await createWorld();
    const now = Date.now();
    const count = ARCHIVE_PAGE_SIZE + 1;
    await db.insert(tickets).values(
      Array.from({ length: count }, (_, i) => ({
        id: crypto.randomUUID(),
        organizationId: w.orgId,
        projectId: w.projectId,
        number: i + 1,
        type: "task" as const,
        title: `Old ${i + 1}`,
        status: "done" as const,
        reporterId: w.owner.id,
        createdBy: w.owner.id,
        rank: `a${String(i).padStart(3, "0")}`,
        // Ticket 1 finished most recently.
        completedAt: now - (20 + i) * DAY,
        createdAt: now,
        updatedAt: now,
      })),
    );

    const first = await archive(w);
    expect(first.tickets).toHaveLength(ARCHIVE_PAGE_SIZE);
    expect(first.tickets[0]?.title).toBe("Old 1");
    expect(first.total).toBe(count);
    expect(first.nextOffset).toBe(ARCHIVE_PAGE_SIZE);

    const second = await archive(w, `offset=${String(first.nextOffset)}`);
    expect(second.tickets.map((t) => t.title)).toEqual([`Old ${count}`]);
    expect(second.nextOffset).toBeNull();
  });

  test("reopening moves the ticket back to To Do and out of the archive", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId, { title: "Came back" });
    await finishedDaysAgo(t, 30);

    const res = await w.member.api.post(`/api/tickets/${t.id}/move`, {
      data: { status: "todo", beforeRank: null, afterRank: null },
    });
    expect(res.status()).toBe(200);

    expect((await archive(w)).tickets).toEqual([]);
    const b = await board(w);
    expect(b.columns.todo.map((c) => c.id)).toEqual([t.id]);
    expect(b.doneHiddenCount).toBe(0);
    const row = await db.query.tickets.findFirst({ where: eq(tickets.id, t.id) });
    expect(row?.completedAt).toBeNull();
  });

  test("checks the session, the organization and the input", async ({ createWorld, anon }) => {
    const a = await createWorld("A");
    const b = await createWorld("B");
    const t = await createTicket(a.owner, a.projectId, { title: "Secret" });
    await finishedDaysAgo(t, 30);
    // Another project in the same org: its tickets are not in WEB's archive.
    const other = await createProject(a.orgId, a.owner.id, "QA");

    expect((await anon.get(`/api/projects/${a.projectId}/archive`)).status()).toBe(401);
    expect((await b.member.api.get(`/api/projects/${a.projectId}/archive`)).status()).toBe(404);
    const bad = await a.member.api.get(`/api/projects/${a.projectId}/archive?offset=-1`);
    expect(bad.status()).toBe(400);
    expect((await json<{ error: { code: string } }>(bad)).error.code).toBeTruthy();
    const otherArchive = await json<ArchiveResponse>(
      await a.member.api.get(`/api/projects/${other}/archive`),
    );
    expect(otherArchive.tickets).toEqual([]);
  });
});
