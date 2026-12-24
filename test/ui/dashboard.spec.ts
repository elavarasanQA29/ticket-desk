import { expect, test } from "@playwright/test";
import {
  DEFAULT_STATUS_NAMES,
  type DashboardTicketsResponse,
  type MeResponse,
} from "@shared/schemas";

test.use({ timezoneId: "Asia/Kolkata", colorScheme: "light" });

const member = { id: "member", name: "Member", email: "member@example.test", image: null };

function teamTicket(number: number): DashboardTicketsResponse["tickets"][number] {
  return {
    id: String(number),
    key: `WEB-${number}`,
    title: `Ticket ${number}`,
    type: "task",
    status: "todo",
    priority: "urgent",
    assigneeName: "Priya",
    dueDate: null,
  };
}

test.beforeEach(async ({ page }) => {
  const me: MeResponse = {
    user: member,
    organization: { id: "org", name: "Demo Studio", slug: "demo-studio" },
    role: "member",
    defaultTicketType: "task",
    statusNames: { ...DEFAULT_STATUS_NAMES, in_review: "QA review" },
  };
  await page.route("**/api/me", (route) => route.fulfill({ json: me }));
  await page.route("**/api/projects", (route) => route.fulfill({ json: { projects: [] } }));
  await page.route("**/api/notifications?*", (route) =>
    route.fulfill({ json: { notifications: [], unreadCount: 0, nextCursor: null } }),
  );
  await page.route("**/api/dashboard/tickets?*", (route) =>
    route.fulfill({ json: { tickets: [], hasMore: false } }),
  );
  await page.route("**/api/dashboard?*", (route) =>
    route.fulfill({
      json: { counts: { todo: 0, in_progress: 0, in_review: 0, done: 0 }, activity: [] },
    }),
  );
});

test("the ticket list pages independently of the activity date range", async ({ page }) => {
  await page.route("**/api/dashboard/tickets?view=all&*", (route) => {
    const first = new URL(route.request().url()).searchParams.get("page") === "1";
    return route.fulfill({ json: { tickets: [teamTicket(first ? 2 : 1)], hasMore: first } });
  });

  await page.goto("/dashboard");
  const list = page.getByRole("region", { name: "All tickets" });
  await expect(list.getByRole("link")).toContainText("Ticket 2");
  await expect(list.getByRole("button", { name: "Previous" })).toBeDisabled();
  await list.getByRole("button", { name: "Next" }).click();
  await expect(list.getByRole("link")).toContainText("Ticket 1");
  await expect(list.getByRole("button", { name: "Next" })).toBeDisabled();

  const week = page.getByRole("button", { name: "This week" });
  await week.click();
  await expect(week).toHaveAttribute("aria-pressed", "true");
  await expect(list.getByRole("link")).toContainText("Ticket 1");
  await list.getByRole("button", { name: "Previous" }).click();
  await expect(list.getByRole("link")).toContainText("Ticket 2");
});

test("Needs attention can retry independently of dashboard activity", async ({ page }) => {
  let unavailable = true;
  await page.route("**/api/dashboard/tickets?view=urgent&*", (route) =>
    unavailable
      ? route.fulfill({
          status: 503,
          json: { error: { code: "unavailable", message: "Try again" } },
        })
      : route.fulfill({ json: { tickets: [], hasMore: false } }),
  );

  await page.goto("/dashboard");
  const attention = page.getByRole("region", { name: "Needs attention" });
  const error = attention.getByRole("alert");
  await expect(error).toContainText("Couldn't load urgent tickets");
  await expect(page.getByText("No ticket activity in this period.")).toBeVisible();
  unavailable = false;
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(attention.getByText("No open urgent tickets across active projects.")).toBeVisible();
});

test("Dashboard prioritizes large status cards and adapts to dates, theme, and screen size", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(new Date("2026-07-16T10:00:00+05:30"));
  const periods = [
    { label: "Today", date: "2026-07-16", count: 1 },
    { label: "This week", date: "2026-07-13", count: 2 },
    { label: "This month", date: "2026-07-01", count: 3 },
  ];
  await page.route("**/api/dashboard?*", async (route) => {
    const params = new URL(route.request().url()).searchParams;
    const period = periods.find(
      ({ date }) => Date.parse(date + "T00:00:00+05:30") === Number(params.get("start")),
    );
    expect(Number(params.get("end"))).toBe(Date.parse("2026-07-17T00:00:00+05:30"));
    if (!period) throw new Error("Unexpected dashboard start date");
    await route.fulfill({
      json: {
        counts: { todo: 0, in_progress: 0, in_review: period.count, done: 0 },
        activity: [
          {
            id: "event",
            action: "updated",
            field: "status",
            newStatus: "in_review",
            actorName: "Priya",
            createdAt: Date.parse(period.date + "T08:00:00+05:30"),
            ticketKey: "WEB-1",
            ticketTitle: "Activity for " + period.label,
            ticketType: "task",
          },
        ],
      },
    });
  });
  await page.goto("/");
  await expect(page).toHaveURL(/\/dashboard$/);
  const nav = page.getByRole("complementary", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText([
    "Dashboard",
    "My work",
    "Notifications",
    "Projects",
    "Settings",
  ]);
  await expect(nav.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  const summary = page.getByRole("region", { name: /tickets updated/i });
  const attention = page.getByRole("region", { name: "Needs attention" });
  const tickets = page.getByRole("region", { name: "All tickets" });
  const activity = page.getByRole("region", { name: /recent activity/i });
  await expect(summary.locator("dt")).toHaveText(["To Do", "In Progress", "QA review", "Done"]);
  const desktopSummary = await summary.boundingBox();
  const desktopAttention = await attention.boundingBox();
  const desktopTickets = await tickets.boundingBox();
  const desktopActivity = await activity.boundingBox();
  expect(desktopSummary?.y).toBeLessThan(desktopAttention?.y ?? 0);
  expect(desktopAttention?.y).toBeLessThan(desktopTickets?.y ?? 0);
  expect(desktopTickets?.x).toBeLessThan(desktopActivity?.x ?? 0);
  const statusGrid = summary.locator("dl");
  const columns = () =>
    statusGrid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
  expect(await columns()).toBe(4);
  const countSize = await summary
    .locator("dd")
    .first()
    .evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize));
  expect(countSize).toBeGreaterThanOrEqual(32);
  for (const period of periods) {
    const button = page.getByRole("button", { name: period.label, exact: true });
    if (period.label !== "Today") await button.click();
    await expect(button).toHaveAttribute("aria-pressed", "true");
    await expect(summary.getByText("QA review", { exact: true })).toBeVisible();
    await expect(summary.locator("dd")).toHaveText(["0", "0", String(period.count), "0"]);
    await expect(activity.getByRole("link")).toContainText("Activity for " + period.label);
    await expect(activity.getByRole("link")).toContainText("Priya moved to QA review");
  }
  const title = page.getByRole("heading", { name: "Dashboard", exact: true });
  const lightText = await title.evaluate((el) => getComputedStyle(el).color);
  await nav.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(title).not.toHaveCSS("color", lightText);
  await expect(activity.getByRole("link")).toBeVisible();
  await nav.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(title).toHaveCSS("color", lightText);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect.poll(columns).toBe(2);
  const mobileSummary = await summary.boundingBox();
  const mobileAttention = await attention.boundingBox();
  const mobileTickets = await tickets.boundingBox();
  const mobileActivity = await activity.boundingBox();
  expect(mobileTickets?.x).toBe(mobileSummary?.x);
  expect(mobileSummary?.y).toBeLessThan(mobileAttention?.y ?? 0);
  expect(mobileAttention?.y).toBeLessThan(mobileTickets?.y ?? 0);
  expect(mobileTickets?.y).toBeLessThan(mobileActivity?.y ?? 0);
  const main = page.getByRole("main");
  expect(await main.evaluate((el) => el.scrollWidth)).toBe(
    await main.evaluate((el) => el.clientWidth),
  );
});

test("a dashboard error can be retried and an empty period shows zero counts", async ({ page }) => {
  let unavailable = true;
  await page.route("**/api/dashboard?*", (route) =>
    unavailable
      ? route.fulfill({
          status: 503,
          json: { error: { code: "unavailable", message: "Try again" } },
        })
      : route.fulfill({
          json: { counts: { todo: 0, in_progress: 0, in_review: 0, done: 0 }, activity: [] },
        }),
  );
  await page.goto("/dashboard");
  const alert = page.getByRole("alert").filter({ hasText: "Couldn't load the dashboard" });
  await expect(alert).toBeVisible();
  unavailable = false;
  await alert.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("No ticket activity in this period.")).toBeVisible();
  await expect(page.getByRole("region", { name: /tickets updated/i }).locator("dd")).toHaveText([
    "0",
    "0",
    "0",
    "0",
  ]);
});
