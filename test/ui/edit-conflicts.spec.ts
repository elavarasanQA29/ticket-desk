import type { Page } from "@playwright/test";
import type { TicketDetail } from "@shared/schemas";
import { createTicket, expect, json, test, type TestUser } from "../support/fixtures";

/** Give the browser the user's session, so the test starts logged in. */
async function logInAs(page: Page, u: TestUser) {
  await page.context().addCookies((await u.api.storageState()).cookies);
}

const doc = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

const detail = async (u: TestUser, key: string) =>
  json<TicketDetail>(await u.api.get(`/api/tickets/${key}`));

/** Opens the ticket, then someone else (admin) rewrites the description behind your back. */
async function openThenAdminEdits(
  page: Page,
  w: { member: TestUser; admin: TestUser },
  id: string,
) {
  await logInAs(page, w.member);
  await page.goto("/p/WEB/t/WEB-1");
  const description = page.getByRole("textbox", { name: "Description" });
  await expect(description).toHaveText("v1");
  const res = await w.admin.api.patch(`/api/tickets/${id}`, {
    data: { descriptionJson: doc("admin's text") },
  });
  expect(res.status()).toBe(200);
  return description;
}

test("a refused description save keeps your text and lets you keep it", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.member, w.projectId, { descriptionJson: doc("v1") });
  const description = await openThenAdminEdits(page, w, t.id);

  await description.click();
  await description.press("ControlOrMeta+End");
  await description.pressSequentially(" mine");

  const banner = page.getByRole("alert").filter({ hasText: "changed the description" });
  await expect(banner).toContainText("admin changed the description while you were editing.");
  // Not saved over theirs, and your text is still in the editor.
  expect((await detail(w.member, t.key)).descriptionJson).toEqual(doc("admin's text"));
  await expect(description).toHaveText("v1 mine");

  await banner.getByRole("button", { name: "Keep mine" }).click();
  await expect(banner).toBeHidden();
  await expect
    .poll(async () => (await detail(w.member, t.key)).descriptionJson)
    .toEqual(doc("v1 mine"));

  // Later edits save normally (checked against the version you kept).
  await description.press("ControlOrMeta+End");
  await description.pressSequentially("!");
  await expect
    .poll(async () => (await detail(w.member, t.key)).descriptionJson)
    .toEqual(doc("v1 mine!"));
  await expect(banner).toBeHidden();
});

test("Use theirs loads the other person's description", async ({ page, createWorld }) => {
  const w = await createWorld();
  const t = await createTicket(w.member, w.projectId, { descriptionJson: doc("v1") });
  const description = await openThenAdminEdits(page, w, t.id);

  await description.click();
  await description.press("ControlOrMeta+End");
  await description.pressSequentially(" mine");
  const banner = page.getByRole("alert").filter({ hasText: "changed the description" });
  await banner.getByRole("button", { name: "Use theirs" }).click();

  await expect(banner).toBeHidden();
  await expect(description).toHaveText("admin's text");

  // Editing their version now saves without a conflict.
  await description.click();
  await description.press("ControlOrMeta+End");
  await description.pressSequentially(" + mine");
  await expect
    .poll(async () => (await detail(w.member, t.key)).descriptionJson)
    .toEqual(doc("admin's text + mine"));
  await expect(banner).toBeHidden();
});

test("a refused title save shows their title and offers Keep mine", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.member, w.projectId, { title: "Old title" });
  await logInAs(page, w.member);
  await page.goto("/p/WEB/t/WEB-1");

  await page.getByRole("button", { name: /Old title/ }).click();
  const input = page.getByRole("textbox", { name: "Title" });
  await expect(input).toBeVisible();
  // Someone renames it while you are typing.
  await w.owner.api.patch(`/api/tickets/${t.id}`, { data: { title: "Owner's title" } });
  await input.fill("My title");
  await input.press("Enter");

  await expect(page.getByText("owner changed the title while you were editing.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Owner's title" })).toBeVisible();
  expect((await detail(w.member, t.key)).title).toBe("Owner's title");

  await page.getByRole("button", { name: "Keep mine" }).click();
  await expect(page.getByRole("heading", { name: "My title" })).toBeVisible();
  await expect.poll(async () => (await detail(w.member, t.key)).title).toBe("My title");
});

test("someone else changing other fields does not block your edits", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.member, w.projectId, { descriptionJson: doc("v1") });
  await logInAs(page, w.member);
  await page.goto("/p/WEB/t/WEB-1");
  const description = page.getByRole("textbox", { name: "Description" });
  await expect(description).toHaveText("v1");
  await w.admin.api.patch(`/api/tickets/${t.id}`, { data: { priority: "urgent" } });

  await description.click();
  await description.press("ControlOrMeta+End");
  await description.pressSequentially(" mine");
  await expect
    .poll(async () => (await detail(w.member, t.key)).descriptionJson)
    .toEqual(doc("v1 mine"));
  await expect(page.getByRole("alert").filter({ hasText: "changed the" })).toHaveCount(0);
});
