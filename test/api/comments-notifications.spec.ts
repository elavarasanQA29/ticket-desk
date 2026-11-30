import { and, eq } from "drizzle-orm";
import type {
  ActivityResponse,
  AttachmentDto,
  CommentDto,
  CommentsResponse,
  NotificationsResponse,
  TicketDetail,
} from "@shared/schemas";
import { attachments, notifications, tickets } from "../../src/server/db/schema";
import { upload } from "../support/r2";
import {
  createOrg,
  createTicket,
  db,
  expect,
  json,
  test,
  type TestUser,
} from "../support/fixtures";

/** A Tiptap doc with some text and @mentions. */
function doc(text: string, mentions: { id: string; label: string }[] = [], images: string[] = []) {
  return {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [
          { type: "text", text },
          ...mentions.map((m) => ({ type: "mention", attrs: { id: m.id, label: m.label } })),
        ],
      },
      ...images.map((src) => ({ type: "image", attrs: { src } })),
    ],
  };
}

function comment(u: TestUser, ticketId: string, bodyJson: unknown) {
  return u.api.post(`/api/tickets/${ticketId}/comments`, { data: { bodyJson } });
}

async function inbox(u: TestUser) {
  return json<NotificationsResponse>(await u.api.get("/api/notifications"));
}

test.describe("comments", () => {
  test("adds a comment, bumps the count, logs history and notifies reporter + assignee", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId, { assigneeId: w.admin.id });
    const res = await comment(w.member, t.id, doc("Looks good"));
    expect(res.status()).toBe(201);
    const dto = await json<CommentDto>(res);
    expect(dto.author.id).toBe(w.member.id);
    expect(dto.editedAt).toBeNull();

    const row = await db.query.tickets.findFirst({ where: eq(tickets.id, t.id) });
    expect(row?.commentCount).toBe(1);

    const history = await json<ActivityResponse>(
      await w.member.api.get(`/api/tickets/${t.id}/activity`),
    );
    expect(history.activity[0]).toMatchObject({
      action: "commented",
      newValue: { commentId: dto.id },
      actor: { id: w.member.id },
    });

    const ownerInbox = await inbox(w.owner);
    expect(ownerInbox.notifications.map((n) => n.type)).toEqual(["commented"]);
    // The admin got "assigned" (from the owner) earlier, then "commented".
    expect((await inbox(w.admin)).notifications.map((n) => n.type).sort()).toEqual([
      "assigned",
      "commented",
    ]);
    // Never notified about your own comment.
    expect((await inbox(w.member)).notifications).toHaveLength(0);
  });

  test("gives @mentioned people `mentioned` instead of `commented`, members only", async ({
    createWorld,
    createUser,
  }) => {
    const w = await createWorld();
    const outsider = await createUser(await createOrg("Other"), "member");
    const t = await createTicket(w.owner, w.projectId);
    await comment(
      w.member,
      t.id,
      doc("Hey", [
        { id: w.owner.id, label: "owner" },
        { id: w.admin.id, label: "admin" },
        { id: outsider.id, label: "outsider" },
      ]),
    );
    const owner = await inbox(w.owner);
    expect(owner.notifications.map((n) => n.type)).toEqual(["mentioned"]);
    expect(typeof owner.notifications[0]?.data?.commentId).toBe("string");
    expect((await inbox(w.admin)).notifications.map((n) => n.type)).toEqual(["mentioned"]);
    expect((await inbox(outsider)).notifications).toHaveLength(0);
  });

  test("rejects an empty comment", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const res = await comment(w.owner, t.id, { type: "doc", content: [{ type: "paragraph" }] });
    expect(res.status()).toBe(400);
  });

  test("lets only the author edit, notifies only newly mentioned people, marks it edited", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    const c = await json<CommentDto>(
      await comment(w.member, t.id, doc("Hi", [{ id: w.admin.id, label: "admin" }])),
    );
    const edit = (u: TestUser, bodyJson: unknown) =>
      u.api.patch(`/api/comments/${c.id}`, { data: { bodyJson } });

    expect((await edit(w.owner, doc("Hijack"))).status()).toBe(403);

    const res = await edit(
      w.member,
      doc("Hi both", [
        { id: w.admin.id, label: "admin" },
        { id: w.owner.id, label: "owner" },
      ]),
    );
    expect(res.status()).toBe(200);
    expect((await json<CommentDto>(res)).editedAt).not.toBeNull();
    expect((await inbox(w.admin)).notifications).toHaveLength(1);
    expect((await inbox(w.owner)).notifications.map((n) => n.type)).toEqual(["mentioned"]);
  });

  test("lets the author or an admin delete; the count goes down and history records it", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const c = await json<CommentDto>(await comment(w.owner, t.id, doc("Mine")));
    expect((await w.member.api.delete(`/api/comments/${c.id}`)).status()).toBe(403);
    expect((await w.admin.api.delete(`/api/comments/${c.id}`)).status()).toBe(200);
    const list = await json<CommentsResponse>(
      await w.owner.api.get(`/api/tickets/${t.id}/comments`),
    );
    expect(list.comments).toHaveLength(0);
    const row = await db.query.tickets.findFirst({ where: eq(tickets.id, t.id) });
    expect(row?.commentCount).toBe(0);
    const history = await json<ActivityResponse>(
      await w.owner.api.get(`/api/tickets/${t.id}/activity`),
    );
    expect(history.activity[0]?.action).toBe("comment_deleted");
  });

  test("links an image pasted before posting to the new comment", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const up = await upload(w.owner.api, t.id, {
      name: "shot.png",
      mimeType: "image/png",
      buffer: Buffer.from([1, 2, 3]),
    });
    const file = await json<AttachmentDto>(up);
    const c = await json<CommentDto>(await comment(w.owner, t.id, doc("", [], [file.url])));
    const row = await db.query.attachments.findFirst({ where: eq(attachments.id, file.id) });
    expect(row?.commentId).toBe(c.id);
  });

  test("hides comments of another organization's ticket (404)", async ({ createWorld }) => {
    const a = await createWorld("A");
    const b = await createWorld("B");
    const t = await createTicket(a.owner, a.projectId);
    const c = await json<CommentDto>(await comment(a.owner, t.id, doc("Secret")));
    const asB = b.owner.api;
    expect((await asB.get(`/api/tickets/${t.id}/comments`)).status()).toBe(404);
    expect((await comment(b.owner, t.id, doc("x"))).status()).toBe(404);
    expect(
      (await asB.patch(`/api/comments/${c.id}`, { data: { bodyJson: doc("x") } })).status(),
    ).toBe(404);
    expect((await asB.delete(`/api/comments/${c.id}`)).status()).toBe(404);
    expect((await asB.get(`/api/tickets/${t.id}/activity`)).status()).toBe(404);
  });
});

test.describe("ticket notifications", () => {
  test("assign + mention in the description gives the other person 2 notifications", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    const res = await w.owner.api.patch(`/api/tickets/${t.id}`, {
      data: {
        assigneeId: w.member.id,
        descriptionJson: doc("Please look", [{ id: w.member.id, label: "member" }]),
      },
    });
    expect(res.status()).toBe(200);
    const mine = await inbox(w.member);
    expect(mine.notifications.map((n) => n.type).sort()).toEqual(["assigned", "mentioned"]);
    expect(mine.unreadCount).toBe(2);
    expect(mine.notifications[0]?.ticket).toEqual({ id: t.id, key: t.key, title: t.title });

    // Saving the same description again does not notify again.
    await w.owner.api.patch(`/api/tickets/${t.id}`, {
      data: { descriptionJson: doc("Please look now", [{ id: w.member.id, label: "member" }]) },
    });
    expect((await inbox(w.member)).notifications).toHaveLength(2);
  });

  test("does not notify you about assigning yourself", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId);
    await w.member.api.patch(`/api/tickets/${t.id}`, { data: { assigneeId: w.member.id } });
    expect((await inbox(w.member)).notifications).toHaveLength(0);
  });

  test("notifies reporter and assignee of a status change", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId, { assigneeId: w.member.id });
    await w.admin.api.post(`/api/tickets/${t.id}/move`, {
      data: { status: "in_review", beforeRank: null, afterRank: null },
    });
    const owner = await inbox(w.owner);
    expect(owner.notifications[0]).toMatchObject({
      type: "status_changed",
      data: { from: "todo", to: "in_review" },
      actor: { id: w.admin.id },
    });
    expect((await inbox(w.member)).notifications[0]?.type).toBe("status_changed");
  });

  test("hides notifications of deleted tickets", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await json<TicketDetail>(
      await w.owner.api.post(`/api/projects/${w.projectId}/tickets`, {
        data: { title: "Gone soon", assigneeId: w.member.id },
      }),
    );
    expect((await inbox(w.member)).unreadCount).toBe(1);
    await w.owner.api.delete(`/api/tickets/${t.id}`);
    const after = await inbox(w.member);
    expect(after.notifications).toHaveLength(0);
    expect(after.unreadCount).toBe(0);
  });
});

test.describe("notifications API", () => {
  test("marks one and all as read, pages with a cursor, and keeps them private", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    for (let i = 0; i < 3; i++) {
      await createTicket(w.owner, w.projectId, { title: `T${i}`, assigneeId: w.member.id });
    }
    const first = await json<NotificationsResponse>(
      await w.member.api.get("/api/notifications?limit=2"),
    );
    expect(first.notifications).toHaveLength(2);
    expect(first.unreadCount).toBe(3);
    expect(first.nextCursor).not.toBeNull();
    const second = await json<NotificationsResponse>(
      await w.member.api.get(
        `/api/notifications?limit=2&cursor=${encodeURIComponent(first.nextCursor ?? "")}`,
      ),
    );
    expect(second.notifications).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    const id = first.notifications[0]?.id ?? "";
    // Someone else's notification looks like it doesn't exist.
    expect((await w.owner.api.post(`/api/notifications/${id}/read`)).status()).toBe(404);
    expect((await w.member.api.post(`/api/notifications/${id}/read`)).status()).toBe(200);
    expect((await inbox(w.member)).unreadCount).toBe(2);

    await w.member.api.post("/api/notifications/read-all");
    expect((await inbox(w.member)).unreadCount).toBe(0);
    const unread = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, w.member.id), eq(notifications.organizationId, w.orgId)));
    expect(unread.every((n) => n.readAt !== null)).toBe(true);
  });

  test("requires a session", async ({ anon }) => {
    expect((await anon.get("/api/notifications")).status()).toBe(401);
  });
});
