import type { Page } from "@playwright/test";
import { createTicket, expect, test, type TestUser } from "../support/fixtures";

/** Give the browser the user's session, so the test starts logged in. */
async function logInAs(page: Page, u: TestUser) {
  await page.context().addCookies((await u.api.storageState()).cookies);
}

test("warns about similar tickets while typing a new title", async ({ page, createWorld }) => {
  const w = await createWorld();
  const existing = await createTicket(w.member, w.projectId, {
    title: "Checkout button does nothing",
  });
  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  await expect(page.getByRole("region", { name: "To Do", exact: true })).toBeVisible();

  await page.getByRole("button", { name: /^New\b/ }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  const title = dialog.getByRole("textbox", { name: "Title" });
  await title.fill("Checkout button broken");
  const link = dialog.getByRole("link", {
    name: `${existing.key}: ${existing.title}`,
    exact: false,
  });
  await expect(link).toBeVisible();
  await expect(dialog.getByText("Similar:")).toBeVisible();
  await expect(link).toHaveAttribute("href", `/p/WEB/t/${existing.key}`);
  await expect(link).toHaveAttribute("target", "_blank");

  await title.fill("Export report");
  await expect(dialog.getByText("Similar:")).toBeHidden();
});
