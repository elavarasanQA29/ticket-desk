import type { Page } from "@playwright/test";
import { DEFAULT_STATUS_NAMES, type MeResponse } from "@shared/schemas";
import { createTicket, expect, json, test, type TestUser } from "../support/fixtures";

/** Give the browser the user's session, so the test starts logged in. */
async function logInAs(page: Page, u: TestUser) {
  await page.context().addCookies((await u.api.storageState()).cookies);
}

/** A board column (a <section> labelled by its heading). */
const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

const field = (page: Page, n: number) =>
  page.getByRole("textbox", { name: new RegExp(`Column ${n}`) });

test("an admin renames the columns; the board, status picker and history use the new names", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.member, w.projectId, { title: "Rename me" });
  // A status change in history, made before the rename: it shows the new names too.
  const moved = await w.member.api.post(`/api/tickets/${t.id}/move`, {
    data: { status: "in_progress", beforeRank: null, afterRank: null },
  });
  expect(moved.status()).toBe(200);

  await logInAs(page, w.admin);
  await page.goto("/settings/columns");
  await expect(page.getByRole("heading", { name: "Columns" })).toBeVisible();
  await field(page, 1).fill("Backlog");
  await field(page, 2).fill("Doing");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Column names saved.")).toBeVisible();

  await page.goto("/p/WEB");
  await expect(column(page, "Backlog")).toBeVisible();
  await expect(column(page, "Doing")).toBeVisible();
  await expect(column(page, "In Review")).toBeVisible();
  await expect(column(page, "To Do")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add ticket to Backlog" })).toBeVisible();

  await page.goto(`/p/WEB/t/${t.key}`);
  await expect(page.getByRole("button", { name: "Status: Doing" })).toBeVisible();
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText(/changed status from Backlog to Doing/)).toBeVisible();

  // Everyone in the organization sees the new names.
  const me = await json<MeResponse>(await w.member.api.get("/api/me"));
  expect(me.statusNames.todo).toBe("Backlog");
});

test("shows a clear error for duplicate names and resets to the defaults", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await logInAs(page, w.owner);
  await page.goto("/settings/columns");

  await field(page, 4).fill("to do");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Each column needs a different name." }),
  ).toBeVisible();
  const me = await json<MeResponse>(await w.owner.api.get("/api/me"));
  expect(me.statusNames).toEqual(DEFAULT_STATUS_NAMES);

  await field(page, 4).fill("Shipped");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Column names saved.")).toBeVisible();
  await expect
    .poll(async () => (await json<MeResponse>(await w.owner.api.get("/api/me"))).statusNames.done)
    .toBe("Shipped");

  await page.getByRole("button", { name: "Reset to defaults" }).click();
  await expect(field(page, 4)).toHaveValue("Done");
  await page.getByRole("button", { name: "Save" }).click();
  await expect
    .poll(async () => (await json<MeResponse>(await w.owner.api.get("/api/me"))).statusNames)
    .toEqual(DEFAULT_STATUS_NAMES);
});

test("members see that only admins can rename columns", async ({ page, createWorld }) => {
  const w = await createWorld();
  await logInAs(page, w.member);
  await page.goto("/settings/columns");
  await expect(page.getByRole("heading", { name: "Admins only" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /Column 1/ })).toHaveCount(0);
});
