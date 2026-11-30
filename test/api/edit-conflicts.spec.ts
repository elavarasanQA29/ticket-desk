import { and, eq } from "drizzle-orm";
import type { TicketDetail } from "@shared/schemas";
import { activity } from "../../src/server/db/schema";
import { createTicket, db, expect, json, test, type TestUser } from "../support/fixtures";

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const patch = (u: TestUser, id: string, data: Record<string, unknown>) =>
  u.api.patch(`/api/tickets/${id}`, { data });

async function fieldChanges(ticketId: string, field: "title" | "description") {
  const rows = await db
    .select()
    .from(activity)
    .where(and(eq(activity.ticketId, ticketId), eq(activity.field, field)));
  return rows.length;
}

test.describe("PATCH /api/tickets/:id baseUpdatedAt (edit conflicts)", () => {
  test("refuses a description save when someone else changed it after the base", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId, { descriptionJson: doc("v1") });
    const base = t.updatedAt;

    expect((await patch(w.admin, t.id, { descriptionJson: doc("admin's text") })).status()).toBe(
      200,
    );

    const res = await patch(w.member, t.id, { descriptionJson: doc("mine"), baseUpdatedAt: base });
    expect(res.status()).toBe(409);
    expect(await res.json()).toEqual({
      error: {
        code: "EDIT_CONFLICT",
        message: "admin changed the description while you were editing.",
      },
    });

    // Nothing was saved and no history row was written for the refused save.
    const detail = await json<TicketDetail>(await w.member.api.get(`/api/tickets/${t.key}`));
    expect(detail.descriptionJson).toEqual(doc("admin's text"));
    expect(await fieldChanges(t.id, "description")).toBe(1);
  });

  test("refuses a title save the same way, but only for the field that was changed", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId, { title: "Old title" });
    const base = t.updatedAt;
    await patch(w.owner, t.id, { title: "Owner's title" });

    const title = await patch(w.member, t.id, { title: "My title", baseUpdatedAt: base });
    expect(title.status()).toBe(409);
    expect(((await title.json()) as { error: { message: string } }).error.message).toBe(
      "owner changed the title while you were editing.",
    );

    // The description was not touched by the owner, so it saves with the same base.
    const description = await patch(w.member, t.id, {
      descriptionJson: doc("fine"),
      baseUpdatedAt: base,
    });
    expect(description.status()).toBe(200);
  });

  test("other fields changed by someone else do not block", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    const base = t.updatedAt;
    await patch(w.admin, t.id, { priority: "urgent", assigneeId: w.admin.id });

    const res = await patch(w.member, t.id, { descriptionJson: doc("mine"), baseUpdatedAt: base });
    expect(res.status()).toBe(200);
    expect((await json<TicketDetail>(res)).priority).toBe("urgent");
  });

  test("your own later edits do not block you", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    const base = t.updatedAt;
    await patch(w.member, t.id, { descriptionJson: doc("first"), baseUpdatedAt: base });

    const res = await patch(w.member, t.id, {
      descriptionJson: doc("second"),
      baseUpdatedAt: base,
    });
    expect(res.status()).toBe(200);
  });

  test("a base taken after the other edit, or no base at all, saves", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    const after = await json<TicketDetail>(
      await patch(w.admin, t.id, { descriptionJson: doc("admin's text") }),
    );

    const fresh = await patch(w.member, t.id, {
      descriptionJson: doc("mine"),
      baseUpdatedAt: after.updatedAt,
    });
    expect(fresh.status()).toBe(200);

    await patch(w.admin, t.id, { descriptionJson: doc("admin again") });
    // "Keep mine" sends no base: it overwrites on purpose.
    const forced = await patch(w.member, t.id, { descriptionJson: doc("keep mine") });
    expect(forced.status()).toBe(200);
    expect((await json<TicketDetail>(forced)).descriptionJson).toEqual(doc("keep mine"));
  });

  test("rejects a base that is not a whole non-negative number", async ({ createWorld }) => {
    const w = await createWorld();
    const t = await createTicket(w.member, w.projectId);
    for (const baseUpdatedAt of [-1, 1.5, "yesterday"]) {
      const res = await patch(w.member, t.id, { title: "x", baseUpdatedAt });
      expect(res.status()).toBe(400);
    }
  });
});

test("two people saving the same base at the same moment: one wins, the other gets 409", async ({
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.member, w.projectId, { descriptionJson: doc("v1") });
  const base = t.updatedAt;

  const results = await Promise.all([
    patch(w.member, t.id, { descriptionJson: doc("member's"), baseUpdatedAt: base }),
    patch(w.admin, t.id, { descriptionJson: doc("admin's"), baseUpdatedAt: base }),
  ]);
  expect(results.map((r) => r.status()).sort()).toEqual([200, 409]);
  expect(await fieldChanges(t.id, "description")).toBe(1);
});
