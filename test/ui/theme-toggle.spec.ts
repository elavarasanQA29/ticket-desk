import { expect, test } from "@playwright/test";
import { DEFAULT_STATUS_NAMES, type MeResponse } from "@shared/schemas";

test("the sidebar theme toggle is clickable with the Next.js dev tools visible", async ({
  page,
}) => {
  const me: MeResponse = {
    user: { id: "member", name: "Member", email: "member@example.test", image: null },
    organization: { id: "org", name: "Ticket Desk", slug: "ticket-desk" },
    role: "member",
    defaultTicketType: "task",
    statusNames: DEFAULT_STATUS_NAMES,
  };
  await page.route("**/api/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { projects: [] } }));
  await page.route("**/api/notifications?*", (route) =>
    route.fulfill({ json: { notifications: [], unreadCount: 0, nextCursor: null } }),
  );
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/projects");

  await expect(page.getByRole("button", { name: "Open Next.js Dev Tools" })).toBeVisible();
  const sidebar = page.getByRole("complementary", { name: "Main" });
  await sidebar.getByRole("button", { name: "Switch to dark theme" }).click({ timeout: 5_000 });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);

  await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
  await sidebar.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
});
