import type { Page } from "@playwright/test";
import type { BoardResponse } from "@shared/schemas";
import { createTicket, expect, json, test, type TestUser, type World } from "../support/fixtures";

// Board cards are dnd-kit sortables, so their role is "button", named "KEY: title".

/** Give the browser the user's session, so the test starts logged in. */
async function logInAs(page: Page, u: TestUser) {
  await page.context().addCookies((await u.api.storageState()).cookies);
}

/** A board column (a <section> labelled by its heading). */
const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

async function board(w: World) {
  return json<BoardResponse>(await w.owner.api.get(`/api/projects/${w.projectId}/board`));
}

test("keeps filters and ticket pickers in view at zoomed desktop sizes", async ({
  page,
  createWorld,
}) => {
  test.slow();
  const w = await createWorld();
  const ticket = await createTicket(w.owner, w.projectId, { title: "Resize this ticket" });
  await Promise.all(
    Array.from({ length: 14 }, (_, i) =>
      createTicket(w.owner, w.projectId, { title: `Parent option ${i + 1}` }),
    ),
  );
  await logInAs(page, w.member);

  const filters = page.getByRole("group", { name: "Board filters" });
  const showSubtasks = filters.getByRole("button", { name: "Show subtasks" });
  const clear = filters.getByRole("button", { name: "Clear", exact: true });
  const parent = page.getByRole("button", { name: "Parent: None" });
  const picker = page.locator('[data-slot="popover-content"]');
  const close = page.getByRole("button", { name: "Close", exact: true });

  // CSS viewports for the three desktop resolutions at 150% zoom, with browser chrome.
  for (const [width, height] of [
    [683, 420],
    [853, 390],
    [911, 420],
  ] as const) {
    await test.step(`${width} × ${height}`, async () => {
      await page.setViewportSize({ width, height });
      await page.goto("/p/WEB");
      await expect(showSubtasks).toBeInViewport({ ratio: 1 });
      await showSubtasks.click();
      await expect(clear).toBeInViewport({ ratio: 1 });
      await clear.click();
      await expect(clear).toHaveCount(0);

      await page.getByRole("button", { name: `${ticket.key}: ${ticket.title}` }).click();
      await parent.evaluate((button) => {
        button.scrollIntoView({ block: "center" });
      });
      await parent.click();
      await expect(picker).toBeInViewport({ ratio: 1 });
      await expect(picker.getByRole("option")).toHaveCount(14);

      const last = picker.getByRole("option").last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(picker).toBeHidden();
      await expect(close).toBeInViewport({ ratio: 1 });
      await close.click();
    });
  }
});

test("restores a rich-text draft for just its ticket and clears it after posting", async ({
  page,
  createWorld,
}) => {
  test.slow();
  const w = await createWorld();
  const first = await createTicket(w.owner, w.projectId, { title: "First ticket" });
  const second = await createTicket(w.owner, w.projectId, { title: "Second ticket" });
  await logInAs(page, w.member);
  await page.goto("/p/WEB");

  const firstCard = page.getByRole("button", { name: `${first.key}: First ticket` });
  const secondCard = page.getByRole("button", { name: `${second.key}: Second ticket` });
  const editor = page.getByRole("textbox", { name: "Write a comment" });
  const close = page.getByRole("button", { name: "Close", exact: true });
  await firstCard.click();
  await editor.fill("Unfinished comment");
  await editor.press("Control+a");
  await page.getByRole("button", { name: "Bold", exact: true }).click();
  await close.click();
  await secondCard.click();
  await expect(editor).toHaveText("");
  await close.click();
  await firstCard.click();
  await expect(editor.locator("strong")).toHaveText("Unfinished comment");
  await page.reload();
  await expect(editor.locator("strong")).toHaveText("Unfinished comment");

  const posted = page.waitForResponse(
    (res) =>
      res.url().endsWith(`/api/tickets/${first.id}/comments`) && res.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Comment", exact: true }).click();
  expect((await posted).status()).toBe(201);
  await page.reload();
  await expect(editor).toHaveText("");
  await expect(page.getByRole("article", { name: "Comment by member" })).toContainText(
    "Unfinished comment",
  );
});

test("changes card properties and copies a link from the actions menu", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, { title: "Quick actions" });
  await logInAs(page, w.member);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/p/WEB");

  const card = page.getByRole("button", { name: `${t.key}: Quick actions` });
  await card.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Change assignee" }).click();
  await page.getByRole("menuitemradio", { name: "admin", exact: true }).click();
  await expect.poll(async () => (await board(w)).columns.todo[0]?.assignee?.id).toBe(w.admin.id);

  await card.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Change priority" }).click();
  await page.getByRole("menuitemradio", { name: "High", exact: true }).click();
  await expect.poll(async () => (await board(w)).columns.todo[0]?.priority).toBe("high");

  await card.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Change status" }).click();
  await page.getByRole("menuitemradio", { name: "In Progress", exact: true }).click();
  await expect(
    column(page, "In Progress").getByRole("button", { name: `${t.key}: Quick actions` }),
  ).toBeVisible();
  await expect.poll(async () => (await board(w)).columns.in_progress[0]?.id).toBe(t.id);

  await card.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(new URL(`/p/WEB/t/${t.key}`, page.url()).href);
  await expect(page).toHaveURL(/\/p\/WEB$/);
});

test("refreshes the board after 30 seconds and pauses while dragging", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, { title: "Moved by a teammate" });
  await logInAs(page, w.member);
  await page.clock.install();
  await page.goto("/p/WEB");

  const cardName = `${t.key}: Moved by a teammate`;
  const card = column(page, "To Do").getByRole("button", { name: cardName });
  await card.press("Space");
  await expect(card).toHaveAttribute("aria-pressed", "true");

  const moved = await w.owner.api.post(`/api/tickets/${t.id}/move`, {
    data: { status: "in_progress", beforeRank: null, afterRank: null },
  });
  expect(moved.ok()).toBe(true);
  const boardPath = `/api/projects/${w.projectId}/board`;
  let requests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === boardPath) requests++;
  });
  await page.clock.runFor(30_100);
  expect(requests).toBe(0);
  await expect(card).toBeAttached();

  await page.keyboard.press("Escape");
  await expect(card).not.toHaveAttribute("aria-pressed", "true");
  await page.clock.runFor(30_100);
  await expect(column(page, "In Progress").getByRole("button", { name: cardName })).toBeVisible();
  expect(requests).toBe(1);
});

test("shows the unread count in the tab title until notifications are read", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await createTicket(w.owner, w.projectId, { assigneeId: w.member.id });
  await logInAs(page, w.member);
  await page.goto("/p/WEB");

  await expect(page).toHaveTitle("(1) Ticket Desk");
  await page.getByRole("button", { name: "Notifications, 1 unread" }).click();
  await page.getByRole("button", { name: "Mark all as read" }).click();
  await expect(page).toHaveTitle("Ticket Desk");
});

test.describe("touch cards", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 393, height: 851 } });

  test("long press opens the menu and holding the grip starts a drag", async ({
    page,
    createWorld,
  }) => {
    const w = await createWorld();
    const t = await createTicket(w.owner, w.projectId, { title: "Touch actions" });
    await logInAs(page, w.member);
    await page.clock.install();
    await page.goto("/p/WEB");

    const device = await page.context().newCDPSession(page);
    const card = page.getByRole("button", { name: `${t.key}: Touch actions` });
    const grip = page.getByTitle("Drag ticket", { exact: true });
    await expect(card).toBeVisible();
    async function hold(target: typeof card) {
      const box = await target.boundingBox();
      if (!box) throw new Error("Touch target is off screen");
      await device.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
      });
      await page.clock.runFor(750);
    }
    const release = () =>
      device.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

    await hold(card);
    await release();
    await expect(page.getByRole("menu", { name: `Actions for ${t.key}` })).toBeVisible();
    await page.getByRole("menuitem", { name: "Change priority" }).tap();
    await page.getByRole("menuitemradio", { name: "High" }).tap();
    await expect.poll(async () => (await board(w)).columns.todo[0]?.priority).toBe("high");
    await expect(page).toHaveURL(/\/p\/WEB$/);

    await hold(grip);
    await expect(card).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("menu", { name: `Actions for ${t.key}` })).toBeHidden();
    await release();
    await expect(card).not.toHaveAttribute("aria-pressed", "true");
  });
});
