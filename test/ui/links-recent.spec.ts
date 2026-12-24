import type { Page } from "@playwright/test";
import { createTicket, expect, test, type TestUser } from "../support/fixtures";

/** Give the browser the user's session, so the test starts logged in. */
async function logInAs(page: Page, u: TestUser) {
  await page.context().addCookies((await u.api.storageState()).cookies);
}

const paragraph = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

test("ticket keys in a description and a comment open that ticket", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await createTicket(w.member, w.projectId, { title: "Target ticket" });
  const source = await createTicket(w.member, w.projectId, {
    title: "Source ticket",
    descriptionJson: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Same as WEB-1, see WEB-99 and ABC-9. " },
            // Inside code: stays text.
            { type: "text", text: "WEB-1", marks: [{ type: "code" }] },
          ],
        },
      ],
    },
  });
  const res = await w.member.api.post(`/api/tickets/${source.id}/comments`, {
    data: { bodyJson: paragraph("Fixed together with WEB-1") },
  });
  expect(res.status()).toBe(201);

  await logInAs(page, w.member);
  await page.goto("/p/WEB/t/WEB-2");
  const description = page.getByRole("textbox", { name: "Description" });
  await expect(description.locator('[data-ticket-link="WEB-1"]')).toHaveCount(1);
  // No project ABC: stays text.
  await expect(description.locator('[data-ticket-link="ABC-9"]')).toHaveCount(0);

  await description.locator('[data-ticket-link="WEB-1"]').click();
  await expect(page).toHaveURL(/\/p\/WEB\/t\/WEB-1$/);
  await expect(page.getByRole("heading", { name: "Target ticket" })).toBeVisible();

  await page.goBack();
  await page.getByRole("article").getByRole("link", { name: "WEB-1" }).click();
  await expect(page).toHaveURL(/\/p\/WEB\/t\/WEB-1$/);

  // A key with no ticket opens the usual not-found view.
  await page.goBack();
  await description.locator('[data-ticket-link="WEB-99"]').click();
  await expect(page.getByRole("heading", { name: "No ticket called WEB-99" })).toBeVisible();

  // The saved description is unchanged (links are only shown, not stored).
  const saved = await w.member.api.get(`/api/tickets/WEB-2`);
  expect(
    JSON.stringify(((await saved.json()) as { descriptionJson: unknown }).descriptionJson),
  ).not.toContain("link");
});

test("the command palette shows recently opened tickets", async ({ page, createWorld }) => {
  test.slow();
  const w = await createWorld();
  const first = await createTicket(w.member, w.projectId, { title: "First ticket" });
  await createTicket(w.member, w.projectId, { title: "Second ticket" });

  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  for (const [key, title] of [
    ["WEB-1", "First ticket"],
    ["WEB-2", "Second ticket"],
  ] as const) {
    await page.getByRole("button", { name: `${key}: ${title}` }).click();
    await expect(page.getByRole("heading", { name: title })).toBeVisible({ timeout: 20_000 });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("heading", { name: title })).toBeHidden();
  }

  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  const recent = palette.locator("[cmdk-group]", {
    has: page.locator("[cmdk-group-heading]", { hasText: "Recent" }),
  });
  await expect(recent.getByRole("option")).toHaveText([
    /WEB-2\s*Second ticket/,
    /WEB-1\s*First ticket/,
  ]);

  // Typing hides Recent and searches instead.
  await palette.getByRole("combobox").fill("First");
  await expect(recent).toBeHidden();
  await palette.getByRole("combobox").fill("");

  await recent.getByRole("option", { name: /WEB-1/ }).click();
  await expect(page).toHaveURL(/\/p\/WEB\/t\/WEB-1$/);

  // Recent tickets survive a reload. Opening a deleted ticket removes it from the list.
  await page.goto("/p/WEB");
  expect((await w.member.api.delete(`/api/tickets/${first.id}`)).ok()).toBe(true);
  await expect(page.getByRole("heading", { name: "WEB board" })).toBeAttached();
  await page.keyboard.press("ControlOrMeta+k");
  await recent.getByRole("option", { name: /WEB-1/ }).click();
  await expect(page.getByRole("heading", { name: "No ticket called WEB-1" })).toBeVisible({
    timeout: 20_000,
  });
  await page.getByRole("button", { name: "Back to the board" }).click();
  await expect(page).toHaveURL(/\/p\/WEB$/);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(recent.getByRole("option")).toHaveText([/WEB-2\s*Second ticket/]);
});
