import { DEFAULT_STATUS_NAMES, type MeResponse, type StatusNames } from "@shared/schemas";
import { expect, json, test } from "../support/fixtures";

const renamed: StatusNames = {
  todo: "Backlog",
  in_progress: "Doing",
  in_review: "QA",
  done: "Shipped",
};

test.describe("status names (column headings)", () => {
  test("default names come with /api/me", async ({ createWorld }) => {
    const w = await createWorld();
    const me = await json<MeResponse>(await w.member.api.get("/api/me"));
    expect(me.statusNames).toEqual(DEFAULT_STATUS_NAMES);
  });

  test("an admin renames columns for the whole org; other orgs keep the defaults", async ({
    createWorld,
  }) => {
    const w = await createWorld("A");
    const other = await createWorld("B");

    const res = await w.admin.api.patch("/api/settings/status-names", {
      data: { statusNames: { ...renamed, todo: "  Backlog  " } },
    });
    expect(res.status()).toBe(200);
    expect((await json<{ statusNames: StatusNames }>(res)).statusNames).toEqual(renamed);

    const me = await json<MeResponse>(await w.member.api.get("/api/me"));
    expect(me.statusNames).toEqual(renamed);
    const otherMe = await json<MeResponse>(await other.owner.api.get("/api/me"));
    expect(otherMe.statusNames).toEqual(DEFAULT_STATUS_NAMES);

    // Saving again (here: reset to defaults) overwrites the earlier names.
    const reset = await w.owner.api.patch("/api/settings/status-names", {
      data: { statusNames: DEFAULT_STATUS_NAMES },
    });
    expect(reset.status()).toBe(200);
    const after = await json<MeResponse>(await w.member.api.get("/api/me"));
    expect(after.statusNames).toEqual(DEFAULT_STATUS_NAMES);
  });

  test("members can't rename columns", async ({ createWorld }) => {
    const w = await createWorld();
    const res = await w.member.api.patch("/api/settings/status-names", {
      data: { statusNames: renamed },
    });
    expect(res.status()).toBe(403);
  });

  test("rejects empty, too long and duplicate names", async ({ createWorld }) => {
    const w = await createWorld();
    for (const statusNames of [
      { ...renamed, done: "   " },
      { ...renamed, done: "x".repeat(25) },
      { ...renamed, done: "qa" },
    ]) {
      const res = await w.admin.api.patch("/api/settings/status-names", { data: { statusNames } });
      expect(res.status()).toBe(400);
      const body = await json<{ error: { code: string } }>(res);
      expect(body.error.code).toBe("VALIDATION");
    }
  });
});
