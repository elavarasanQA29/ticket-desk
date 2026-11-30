import { expect, test, type Locator } from "@playwright/test";
import { DEFAULT_STATUS_NAMES, type MeResponse } from "@shared/schemas";

async function expectLoadedImage(logo: Locator) {
  await expect(logo).toBeVisible();
  await expect
    .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
}

test("shows Ticket Desk branding on sign-in and invite pages", async ({ page }) => {
  await page.route("**/api/me", (route) => route.fulfill({ status: 401 }));
  await page.route("**/api/invitations/*", (route) => route.fulfill({ status: 404 }));
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/login");

  const mark = page.locator("header img[src='/ticket-desk-mark.png']");
  const title = page.locator("header").getByText("Ticket Desk", { exact: true });
  await expect(title).toBeVisible();
  await expect(page).toHaveTitle("Ticket Desk");
  await expectLoadedImage(mark);

  await page.goto(`/invite/${crypto.randomUUID()}`);
  await expect(page.getByRole("heading", { name: "Invite not valid" })).toBeVisible();
  await expect(title).toBeVisible();
  await expectLoadedImage(mark);
});

test("serves a browser-decodable Ticket Desk favicon on the standard path", async ({
  page,
  request,
}) => {
  await page.route("**/api/me", (route) => route.fulfill({ status: 401 }));
  await page.goto("/login");

  const tabIcon = page.locator('head link[rel="icon"]');
  // Turbopack adds a cache-busting query while keeping the standard favicon path.
  await expect(tabIcon).toHaveAttribute("href", /^\/favicon\.ico(?:\?.*)?$/);
  const icon = await request.get(await tabIcon.evaluate((link: HTMLLinkElement) => link.href));
  expect(icon.ok()).toBe(true);
  expect(icon.headers()["content-type"]).toContain("image/x-icon");
  // Playwright aborts favicon requests when page routing is enabled.
  const encodedIcon = (await icon.body()).toString("base64");
  const width = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/x-icon;base64,${data}`;
    await image.decode();
    return image.naturalWidth;
  }, encodedIcon);
  expect(width).toBeGreaterThanOrEqual(16);
});

test("shows the Ticket Desk mark in expanded, collapsed and mobile navigation", async ({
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
  await page.goto("/projects");

  const sidebar = page.getByRole("complementary", { name: "Main" });
  await expectLoadedImage(sidebar.locator("img[src='/ticket-desk-mark.png']"));
  await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
  await expectLoadedImage(sidebar.getByRole("img", { name: "Ticket Desk" }));
  await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open menu" }).click();
  const mobileMenu = page.getByRole("dialog", { name: "Ticket Desk" });
  await expectLoadedImage(mobileMenu.locator("img[src='/ticket-desk-mark.png']"));
});
