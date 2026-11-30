import type { SearchResult } from "@shared/schemas";
import { createProject, createTicket, expect, json, test } from "../support/fixtures";

const similar = (projectId: string, q: string) =>
  `/api/projects/${projectId}/tickets/similar?q=${encodeURIComponent(q)}`;

test.describe("GET /api/projects/:projectId/tickets/similar", () => {
  test("returns close titles in this project, best match first, without deleted ones", async ({
    createWorld,
  }) => {
    const w = await createWorld();
    const close = await createTicket(w.member, w.projectId, {
      title: "Login button broken on Safari",
    });
    const partial = await createTicket(w.member, w.projectId, { title: "Login button too small" });
    await createTicket(w.member, w.projectId, { title: "Export to CSV" });
    const deleted = await createTicket(w.member, w.projectId, { title: "Safari login broken" });
    expect((await w.owner.api.delete(`/api/tickets/${deleted.id}`)).status()).toBe(200);
    const otherProject = await createProject(w.orgId, w.owner.id, "OPS");
    await createTicket(w.member, otherProject, { title: "Login button broken on Safari" });

    const res = await w.member.api.get(similar(w.projectId, "Safari login button broken"));
    expect(res.status()).toBe(200);
    const body = await json<SearchResult[]>(res);
    expect(body.map((t) => t.key)).toEqual([close.key, partial.key]);
  });

  test("returns nothing for a one-word title", async ({ createWorld }) => {
    const w = await createWorld();
    await createTicket(w.member, w.projectId, { title: "Crash on start" });
    const body = await json<SearchResult[]>(await w.member.api.get(similar(w.projectId, "Crash")));
    expect(body).toEqual([]);
  });

  test("is 401 logged out, 404 for another organization, 400 without q", async ({
    createWorld,
    anon,
  }) => {
    const a = await createWorld("A");
    const b = await createWorld("B");
    expect((await anon.get(similar(a.projectId, "login button"))).status()).toBe(401);
    expect((await b.member.api.get(similar(a.projectId, "login button"))).status()).toBe(404);
    expect((await a.member.api.get(`/api/projects/${a.projectId}/tickets/similar`)).status()).toBe(
      400,
    );
  });
});
