import type { Page } from "@playwright/test";
import { createBugResponseSchema } from "@shared/schemas";
import { expect, test, type TestUser } from "../support/fixtures";

async function logIn(page: Page, u: TestUser) {
  await page.context().clearCookies();
  await page.context().addCookies((await u.api.storageState()).cookies);
}

test("a member creates a key in Profile once, sees the AI ticket history, and revokes it with the keyboard", async ({
  page,
  createWorld,
  anon,
}) => {
  test.setTimeout(60_000);
  const w = await createWorld();
  await logIn(page, w.member);
  await page.goto("/profile");
  await expect(page.getByText("You have no API keys yet.")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Bug workflow access" })).not.toBeChecked();

  const name = page.getByRole("textbox", { name: "Key name" });
  await name.fill("Claude bug logger");
  await name.press("Enter");
  const reveal = page.getByRole("textbox", { name: "New API key" });
  await expect(reveal).toBeFocused();
  const key = await reveal.inputValue();
  expect(key.startsWith("tdk_")).toBe(true);
  await page.getByRole("button", { name: "Done", exact: true }).press("Enter");
  await expect(name).toBeFocused();
  await expect(reveal).toHaveCount(0);

  const list = page.getByRole("table", { name: "Your API keys" });
  await expect(list.getByRole("cell", { name: "Claude bug logger", exact: true })).toBeVisible();
  await expect(list.getByRole("cell", { name: "Bug logging", exact: true })).toBeVisible();
  await expect(list.getByRole("cell", { name: "Never" })).toBeVisible();

  const report = { title: "Safari login is broken", assignee_email: w.admin.email };
  const authorization = { Authorization: `Bearer ${key}` };
  const create = await anon.post("/api/v1/tickets", { headers: authorization, data: report });
  expect(create.status()).toBe(201);
  const ticket = createBugResponseSchema.parse(await create.json());
  await page.goto(ticket.url);
  await page.getByRole("tab", { name: "History" }).click();
  await expect(page.getByText("Created via API by Claude bug logger")).toBeVisible();

  await page.goto("/profile");
  await expect(reveal).toHaveCount(0);
  await expect(list.getByRole("cell", { name: "Never" })).toHaveCount(0);
  const revoke = page.getByRole("button", { name: "Revoke Claude bug logger" });
  await revoke.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Revoke API key?" });
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await cancel.press("Escape");
  await expect(revoke).toBeFocused();
  await revoke.press("Enter");
  await dialog.getByRole("button", { name: "Revoke key" }).press("Enter");
  await expect(page.getByText("You have no API keys yet.")).toBeVisible();

  const rejected = await anon.post("/api/v1/tickets", { headers: authorization, data: report });
  expect(rejected.status()).toBe(401);
});

test("a member can opt in to bug workflow access when creating a key", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await logIn(page, w.member);
  await page.goto("/profile");
  const workflow = page.getByRole("checkbox", { name: "Bug workflow access" });
  await expect(workflow).not.toBeChecked();
  await expect(workflow).toHaveAccessibleDescription(
    /comment on.*Without it, the key can only file bugs/,
  );
  await page.getByRole("textbox", { name: "Key name" }).fill("Automation");
  await workflow.check();
  await page.getByRole("button", { name: "Create API key" }).click();
  await expect(page.getByRole("textbox", { name: "New API key" })).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(workflow).not.toBeChecked();
  await expect(page.getByRole("row", { name: /Automation/ })).toContainText("Bug workflow");
});

test("the workflow access checkbox lines up with its label", async ({ page, createWorld }) => {
  const w = await createWorld();
  await logIn(page, w.member);
  await page.goto("/profile");
  const box = await page.locator("#api-key-bug-workflow").boundingBox();
  const label = await page.locator('label[for="api-key-bug-workflow"]').boundingBox();
  if (!box || !label) throw new Error("checkbox or label not rendered");
  // Vertical centers should match within 1px.
  expect(Math.abs(box.y + box.height / 2 - (label.y + label.height / 2))).toBeLessThanOrEqual(1);
});

test("admins see everyone's keys in Settings and revoke a member's key; members are blocked", async ({
  page,
  createWorld,
}) => {
  test.setTimeout(60_000);
  const w = await createWorld();
  const res = await w.member.api.post("/api/api-keys", { data: { name: "QA laptop" } });
  expect(res.status()).toBe(201);

  await logIn(page, w.admin);
  await page.goto("/settings/members");
  await page.getByRole("link", { name: "API Keys" }).click();
  const list = page.getByRole("table", { name: "All API keys" });
  const row = list.getByRole("row", { name: /QA laptop/ });
  // The fixture names each user after their role, so the Owner column shows "member".
  await expect(row.getByRole("cell", { name: "member", exact: true })).toBeVisible();
  await row.getByRole("button", { name: "Revoke QA laptop" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Revoke key" }).click();
  await expect(page.getByText("No API keys yet.")).toBeVisible();

  await logIn(page, w.member);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Admins only" })).toBeVisible();
});

test("shows a retry when the Profile key list fails to load", async ({ page, createWorld }) => {
  const w = await createWorld();
  await logIn(page, w.member);
  const keyList = "**/api/api-keys";
  await page.route(keyList, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: "INTERNAL", message: "Something went wrong" } },
    }),
  );
  await page.goto("/profile");
  // Next.js adds its own empty route-announcer alert, so pick ours by its text.
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't load API keys" })).toBeVisible();
  await page.unroute(keyList);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("You have no API keys yet.")).toBeVisible();
});
