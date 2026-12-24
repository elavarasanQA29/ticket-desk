import { eq } from "drizzle-orm";
import type { ArchiveResponse, BoardResponse, SearchResult } from "@shared/schemas";
import { tickets } from "../../src/server/db/schema";
import { createProject, createTicket, db, expect, json, test } from "../support/fixtures";

const boardKeys = (board: BoardResponse) =>
  Object.values(board.columns)
    .flat()
    .map((t) => t.key)
    .sort();

test.describe("search by bare ticket number", () => {
  test("the palette finds ticket 2 in every project, exact matches first", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const ops = await createProject(w.orgId, w.owner.id, "OPS");
    await createTicket(w.owner, w.projectId, { title: "Login page" }); // WEB-1
    await createTicket(w.owner, w.projectId, { title: "Checkout bug" }); // WEB-2
    await createTicket(w.owner, w.projectId, { title: "Version 2 rollout" }); // WEB-3, title has "2"
    await createTicket(w.owner, ops, { title: "Server alerts" }); // OPS-1
    await createTicket(w.owner, ops, { title: "Disk cleanup" }); // OPS-2

    // Another org's ticket 2 never shows up.
    const other = await createWorld("Other");
    await createTicket(other.owner, other.projectId, { title: "Other one" });
    await createTicket(other.owner, other.projectId, { title: "Other two" });

    for (const q of ["2", "%232"]) {
      const res = await json<SearchResult[]>(await w.member.api.get(`/api/search?q=${q}`));
      const keys = res.map((r) => r.key);
      expect(keys.slice(0, 2).sort()).toEqual(["OPS-2", "WEB-2"]);
      expect(keys.slice(2)).toEqual(q === "2" ? ["WEB-3"] : []);
    }

    const none = await json<SearchResult[]>(await w.member.api.get("/api/search?q=99"));
    expect(none).toEqual([]);
  });

  test("the board and archive search find a ticket by its number", async ({ createWorld }) => {
    const w = await createWorld();
    await createTicket(w.owner, w.projectId, { title: "Login page" }); // WEB-1
    const second = await createTicket(w.owner, w.projectId, { title: "Checkout bug" }); // WEB-2
    await createTicket(w.owner, w.projectId, { title: "Profile page" }); // WEB-3

    const board = `/api/projects/${w.projectId}/board`;
    for (const q of ["2", "%232", "WEB-2"]) {
      expect(
        boardKeys(await json<BoardResponse>(await w.member.api.get(`${board}?q=${q}`))),
      ).toEqual(["WEB-2"]);
    }
    expect(boardKeys(await json<BoardResponse>(await w.member.api.get(`${board}?q=9`)))).toEqual(
      [],
    );

    // A ticket finished 20 days ago left the board; the Archive search finds it by its number.
    await db
      .update(tickets)
      .set({ status: "done", completedAt: Date.now() - 20 * 24 * 60 * 60 * 1000 })
      .where(eq(tickets.id, second.id));
    const archive = await json<ArchiveResponse>(
      await w.member.api.get(`/api/projects/${w.projectId}/archive?q=2`),
    );
    expect(archive.tickets.map((t) => t.key)).toEqual(["WEB-2"]);
  });
});
