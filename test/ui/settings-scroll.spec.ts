import { expect, test } from "@playwright/test";
import { DEFAULT_STATUS_NAMES, type MeResponse, type Project } from "@shared/schemas";

test("Settings scrolls without a second scrollbar on the browser window", async ({ page }) => {
  const me: MeResponse = {
    user: { id: "owner", name: "Owner", email: "owner@example.test", image: null },
    organization: { id: "org", name: "Demo Studio", slug: "demo-studio" },
    role: "owner",
    defaultTicketType: "task",
    statusNames: DEFAULT_STATUS_NAMES,
  };
  const projects: Project[] = Array.from({ length: 14 }, (_, index) => ({
    id: `project-${index}`,
    key: `P${index}`,
    name: `Project ${index}`,
    description: null,
    createdAt: 0,
    archivedAt: null,
  }));
  await page.setViewportSize({ width: 1120, height: 400 });
  await page.route("**/api/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { projects } }));
  await page.route("**/api/notifications?*", (route) =>
    route.fulfill({ json: { notifications: [], unreadCount: 0, nextCursor: null } }),
  );
  await page.route("**/api/members", (route) => route.fulfill({ json: { members: [] } }));
  await page.route("**/api/auth/organization/list-invitations?*", (route) =>
    route.fulfill({ json: [] }),
  );

  await page.goto("/settings/members");
  const sidebar = page.getByRole("complementary", { name: "Main" });
  const lastProject = sidebar.getByRole("link", { name: "P13 Project 13" });
  const pendingInvites = page.getByRole("heading", { name: "Pending invites" });
  await expect(lastProject).toBeVisible();
  await expect(pendingInvites).toBeVisible();
  const windowOverflow = () =>
    page.locator("html").evaluate((root) => root.scrollHeight - root.clientHeight);
  expect(await windowOverflow()).toBe(0);

  const settings = page.getByRole("main");
  await settings.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => settings.evaluate((main) => main.scrollTop)).toBeGreaterThan(0);
  await expect(pendingInvites).toBeInViewport();

  await lastProject.scrollIntoViewIfNeeded();
  await expect(lastProject).toBeInViewport();
  await expect(page.getByRole("banner")).toBeInViewport({ ratio: 1 });
  expect(await windowOverflow()).toBe(0);
});

test("Profile scrolls without a second scrollbar on the browser window", async ({ page }) => {
  const me: MeResponse = {
    user: { id: "owner", name: "Owner", email: "owner@example.test", image: null },
    organization: { id: "org", name: "Demo Studio", slug: "demo-studio" },
    role: "owner",
    defaultTicketType: "task",
    statusNames: DEFAULT_STATUS_NAMES,
  };
  await page.setViewportSize({ width: 1120, height: 400 });
  await page.route("**/api/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { projects: [] } }));
  await page.route("**/api/notifications?*", (route) =>
    route.fulfill({ json: { notifications: [], unreadCount: 0, nextCursor: null } }),
  );

  await page.goto("/profile");
  // The hidden theme radios sit at the bottom of the scrolling page.
  await expect(page.getByRole("radio", { name: "System" })).toBeAttached();
  const windowOverflow = () =>
    page.locator("html").evaluate((root) => root.scrollHeight - root.clientHeight);
  expect(await windowOverflow()).toBe(0);
});
