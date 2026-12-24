import type { Locator, Page } from "@playwright/test";
import {
  DEFAULT_STATUS_NAMES,
  type MeResponse,
  type NotificationDto,
  type NotificationsResponse,
} from "@shared/schemas";
import { expect, test } from "../support/fixtures";

/** Hovered and selected fills must differ clearly from what is behind them (1.04 before the fix). */
const HIGHLIGHT = 1.25;
/** WCAG 1.4.11: the outline of a control against its surroundings. */
const OUTLINE = 3;
/** --accent in dark mode. */
const BRAND = "rgb(129, 140, 248)";

/** Contrast of an element's fill or border against what is painted behind it, alpha included. */
function contrast(locator: Locator, part: "backgroundColor" | "borderTopColor") {
  return locator.evaluate((el, property) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No 2d canvas");
    const paint = (color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    };
    const luminance = () => {
      const [r = 0, g = 0, b = 0] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (v) => {
        const c = v / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    const behind: Element[] = [];
    for (let e = el.parentElement; e; e = e.parentElement) behind.unshift(e);
    paint("white");
    for (const e of behind) paint(getComputedStyle(e).backgroundColor);
    const back = luminance();
    paint(getComputedStyle(el)[property]);
    const front = luminance();
    return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05);
  }, part);
}

/** Polls, because fills and borders fade in. */
async function expectFill(locator: Locator, min = HIGHLIGHT) {
  await expect.poll(() => contrast(locator, "backgroundColor")).toBeGreaterThanOrEqual(min);
}

async function expectOutline(locator: Locator) {
  await expect.poll(() => contrast(locator, "borderTopColor")).toBeGreaterThanOrEqual(OUTLINE);
}

async function openDark(page: Page, path: string) {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto(path);
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
}

test("dark mode board controls show their outline, hover, selected and focus states", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await page.context().addCookies((await w.owner.api.storageState()).cookies);
  await openDark(page, "/p/WEB");

  const filters = page.getByRole("group", { name: "Board filters" });
  const subtasks = filters.getByRole("button", { name: "Show subtasks" });
  const view = page.getByRole("group", { name: "View" });
  const boardView = view.getByRole("button", { name: "Board" });
  const listView = view.getByRole("button", { name: "List" });

  await test.step("outline buttons and inputs", async () => {
    await expectOutline(subtasks);
    await expectOutline(filters.getByRole("searchbox", { name: "Search tickets" }));
    await subtasks.hover();
    await expectFill(subtasks);
  });

  await test.step("a pressed filter has the brand border and a fill", async () => {
    await subtasks.click();
    await expect(subtasks).toHaveAttribute("aria-pressed", "true");
    await page.mouse.move(0, 0);
    await expect(subtasks).toHaveCSS("border-top-color", BRAND);
    await expectFill(subtasks);
    await subtasks.click();
    await expect(subtasks).toHaveAttribute("aria-pressed", "false");
    await page.mouse.move(0, 0);
    await expect(subtasks).not.toHaveCSS("border-top-color", BRAND);
  });

  await test.step("ghost buttons, selected and hovered", async () => {
    await expect(boardView).toHaveAttribute("aria-pressed", "true");
    await expectFill(boardView);
    await boardView.hover();
    await expectFill(boardView);
    await listView.hover();
    await expectFill(listView);
  });

  await test.step("keyboard focus", async () => {
    await page.keyboard.press("Tab");
    await subtasks.focus();
    await expect(subtasks).toHaveCSS("border-top-color", BRAND);
  });

  await test.step("menu item highlight", async () => {
    await filters.getByRole("button", { name: "Type", exact: true }).click();
    const item = page.getByRole("menuitemcheckbox", { name: "Bug" });
    await item.hover();
    await expectFill(item);
    await page.keyboard.press("Escape");
  });

  await test.step("selected column tab on a phone", async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    const columns = page.getByRole("navigation", { name: "Columns" });
    await expectFill(columns.locator('button[aria-current="true"]'));
  });
});

test("dark mode sets unread notifications and the current page apart", async ({ page }) => {
  const user = { id: "member", name: "Member", email: "member@example.test", image: null };
  const me: MeResponse = {
    user,
    organization: { id: "org", name: "Demo Studio", slug: "demo-studio" },
    role: "member",
    defaultTicketType: "task",
    statusNames: DEFAULT_STATUS_NAMES,
  };
  const notification = (id: string, title: string, readAt: number | null): NotificationDto => ({
    id,
    type: "assigned",
    actor: user,
    ticket: { id: `ticket-${id}`, key: "WEB-1", title },
    data: null,
    readAt,
    createdAt: Date.now(),
  });
  const notifications: NotificationsResponse = {
    notifications: [
      notification("1", "Unread ticket", null),
      notification("2", "Read ticket", Date.now()),
    ],
    unreadCount: 1,
    nextCursor: null,
  };
  await page.route("**/api/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { projects: [] } }));
  await page.route("**/api/notifications?*", (route) => route.fulfill({ json: notifications }));
  await openDark(page, "/projects");

  const sidebar = page.getByRole("complementary", { name: "Main" });
  await expectFill(sidebar.getByRole("link", { name: "Projects", exact: true }));
  const toggle = sidebar.getByRole("button", { name: "Switch to light theme" });
  await toggle.hover();
  await expectFill(toggle);

  await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
  const latest = page.getByRole("list", { name: "Latest notifications" });
  const unread = latest.getByRole("link", { name: /Unread ticket/ });
  const read = latest.getByRole("link", { name: /Read ticket/ });
  await page.mouse.move(0, 0);
  await expectFill(unread, 1.1);
  await expect.poll(() => contrast(read, "backgroundColor")).toBe(1);
  await read.hover();
  await expectFill(read);
});
