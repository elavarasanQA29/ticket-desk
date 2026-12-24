import type { Page } from "@playwright/test";
import type { BoardResponse, CommentsResponse } from "@shared/schemas";
import {
  createProject,
  createTicket,
  expect,
  json,
  PASSWORD,
  test,
  type TestUser,
  type World,
} from "../support/fixtures";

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

test("lands on Dashboard, sees a new ticket immediately and opens a teammate's ticket", async ({
  page,
  createWorld,
}) => {
  test.slow();
  const w = await createWorld();
  const secondProject = await createProject(w.orgId, w.owner.id, "OPS");
  const ticket = await createTicket(w.owner, secondProject, {
    title: "Review invoice",
    assigneeId: w.admin.id,
    priority: "urgent",
  });
  await page.goto("/login");
  await page.getByLabel("Email").fill(w.member.email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  const cookies = await page.context().cookies();
  expect(cookies.map((cookie) => cookie.name)).toContain("ticket-desk.session_token");

  const allTickets = page.getByRole("region", { name: "All tickets" });
  const attention = page.getByRole("region", { name: "Needs attention" });
  const urgentTicket = attention.getByRole("link", { name: /Review invoice/ });
  await expect(urgentTicket).toContainText("admin");
  await expect(urgentTicket).toContainText("To Do");
  await expect(allTickets.getByRole("link", { name: /Review invoice/ })).toBeVisible();
  const activity = page.getByRole("region", { name: /recent activity/i });
  await expect(activity.getByRole("link", { name: new RegExp(ticket.title) })).toBeVisible();
  await page.getByRole("button", { name: /^New\b/ }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Follow up on invoice");
  await dialog.getByRole("button", { name: /Create ticket/ }).click();
  await expect(activity.getByRole("link", { name: /Follow up on invoice/ })).toBeVisible();
  await expect(allTickets.getByRole("link", { name: /Follow up on invoice/ })).toContainText(
    "Unassigned",
  );
  await page.getByRole("link", { name: "My work", exact: true }).click();
  await expect(page.getByText("Nothing assigned to you.", { exact: false })).toBeVisible();
  await page.getByRole("link", { name: "Dashboard", exact: true }).click();
  await urgentTicket.click();
  await expect(page).toHaveURL(`/p/OPS/t/${ticket.key}`);
  await expect(page.getByText("No comments yet. Start the conversation.")).toBeVisible();
});

test("my avatar shows tickets assigned to me, reported by me, or assigned by me", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const assignedToMe = await createTicket(w.owner, w.projectId, {
    title: "Assigned to me",
    assigneeId: w.member.id,
  });
  const reportedByMe = await createTicket(w.member, w.projectId, { title: "Reported by me" });
  const assignedByMe = await createTicket(w.owner, w.projectId, { title: "Assigned by me" });
  const unrelated = await createTicket(w.owner, w.projectId, {
    title: "Unrelated ticket",
    assigneeId: w.admin.id,
  });
  const reportAssignment = await w.owner.api.patch(`/api/tickets/${reportedByMe.id}`, {
    data: { assigneeId: w.admin.id },
  });
  expect(reportAssignment.ok()).toBe(true);
  const myAssignment = await w.member.api.patch(`/api/tickets/${assignedByMe.id}`, {
    data: { assigneeId: w.admin.id },
  });
  expect(myAssignment.ok()).toBe(true);

  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  const myAvatar = page.getByRole("group", { name: "Board filters" }).getByRole("button", {
    name: /\bmember\b/,
  });
  const card = (ticket: { key: string; title: string }) =>
    page.getByRole("button", { name: `${ticket.key}: ${ticket.title}`, exact: true });
  await expect(card(unrelated)).toBeVisible();
  await myAvatar.click();
  await expect(card(unrelated)).toBeHidden();
  await expect(card(assignedToMe)).toBeVisible();
  await expect(card(reportedByMe)).toBeVisible();
  await expect(card(assignedByMe)).toBeVisible();

  await page.reload();
  await expect(myAvatar).toHaveAttribute("aria-pressed", "true");
  await expect(card(reportedByMe)).toBeVisible();
  await expect(card(unrelated)).toBeHidden();
  await myAvatar.click();
  await expect(card(unrelated)).toBeVisible();

  await page.goto(`/p/WEB?assignee=${w.member.id}`);
  await expect(myAvatar).toHaveAttribute("aria-pressed", "true");
  await expect(card(assignedToMe)).toBeVisible();
  await expect(card(reportedByMe)).toBeHidden();
  await expect(card(assignedByMe)).toBeHidden();
  await myAvatar.click();
  await expect(card(unrelated)).toBeVisible();

  await page.getByRole("button", { name: "Assigned to me", exact: true }).click();
  await expect(card(unrelated)).toBeHidden();
  await expect(card(assignedToMe)).toBeVisible();
  await expect(card(assignedByMe)).toBeHidden();
  await expect(card(reportedByMe)).toBeHidden();
});

test("Assigned to me shows just the tickets assigned to me", async ({ page, createWorld }) => {
  const w = await createWorld();
  const mine = await createTicket(w.owner, w.projectId, {
    title: "Assigned to me",
    assigneeId: w.member.id,
  });
  const other = await createTicket(w.owner, w.projectId, {
    title: "Assigned to admin",
    assigneeId: w.admin.id,
  });

  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  const card = (ticket: { key: string; title: string }) =>
    page.getByRole("button", { name: `${ticket.key}: ${ticket.title}`, exact: true });
  await expect(card(other)).toBeVisible();

  const assignedToMe = page.getByRole("button", { name: "Assigned to me", exact: true });
  await assignedToMe.click();
  await expect(assignedToMe).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/assignee=me/);
  await expect(card(mine)).toBeVisible();
  await expect(card(other)).toBeHidden();

  await assignedToMe.click();
  await expect(card(other)).toBeVisible();
});

test("creates a ticket from the New ticket dialog", async ({ page, createWorld }) => {
  const w = await createWorld();
  await logInAs(page, w.member);
  await page.goto("/p/WEB?relatedToMe=1");
  await expect(page.getByText("No tickets match these filters.")).toBeVisible();

  await page.getByRole("button", { name: /^New\b/ }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await dialog.getByRole("textbox", { name: "Title" }).fill("Checkout button does nothing");
  // Hold the refresh so only the create response can put the new card on the board.
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/projects/*/board?relatedToMe=1", async (route) => {
    await held;
    await route.continue();
  });
  try {
    await dialog.getByRole("button", { name: /Create ticket/ }).click();
    await expect(dialog).toBeHidden();
    await expect(
      column(page, "To Do").getByRole("button", {
        name: "WEB-1: Checkout button does nothing",
      }),
    ).toBeVisible();
  } finally {
    release();
  }

  expect((await board(w)).columns.todo.map((t) => t.title)).toEqual([
    "Checkout button does nothing",
  ]);
});

test("personal settings apply to the new ticket dialog and Quick Add", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  const preference = page.getByRole("combobox", { name: "Default ticket type" });
  await expect(preference).toHaveValue("task");
  await preference.selectOption("story");
  await expect(page.getByText("Default ticket type saved.")).toBeVisible();
  await page.reload();
  await expect(preference).toHaveValue("story");
  await page.goto("/p/WEB");
  await expect(column(page, "To Do")).toBeVisible();
  await page.getByRole("button", { name: /^New\b/ }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  const type = dialog.getByRole("combobox", { name: "Type", exact: true });
  await expect(type).toHaveText("Story");
  await type.click();
  await page.getByRole("option", { name: "Bug" }).click();
  await dialog.getByRole("textbox", { name: "Title" }).fill("Override");
  await dialog.getByRole("button", { name: /Create ticket/ }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Add ticket to To Do" }).click();
  const quick = page.getByRole("textbox", { name: "New ticket title in To Do" });
  await quick.fill("Quick story");
  await quick.press("Enter");
  await expect
    .poll(async () => (await board(w)).columns.todo.map((t) => [t.title, t.type]))
    .toEqual([
      ["Override", "bug"],
      ["Quick story", "story"],
    ]);
});

test("failed create keeps the draft, and Create another respects the board filter", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await logInAs(page, w.member);
  await page.goto("/p/WEB?q=checkout");
  await expect(page.getByText("No tickets match these filters.")).toBeVisible();
  await page.getByRole("button", { name: /^New\b/ }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  const title = dialog.getByRole("textbox", { name: "Title" });
  const submit = dialog.getByRole("button", { name: /Create ticket/ });
  await title.fill("Review invoice");
  await dialog.getByRole("checkbox", { name: "Create another" }).check();
  await page.route(
    "**/api/projects/*/tickets",
    (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: "TEMPORARY", message: "Please retry" } },
      }),
    { times: 1 },
  );
  await submit.click();
  await expect(dialog.getByText("Please retry")).toBeVisible();
  await expect(title).toHaveValue("Review invoice");
  const refreshPattern = "**/api/projects/*/board?*";
  await page.route(refreshPattern, (route) => route.abort());
  await submit.click();
  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  await expect(page.getByText("No tickets match these filters.", { exact: true })).toBeAttached();
  await title.fill("Fix checkout");
  await dialog.getByRole("checkbox", { name: "Create another" }).uncheck();
  await submit.click();
  await expect(dialog).toBeHidden();
  await expect(
    column(page, "To Do").getByRole("button", { name: "WEB-2: Fix checkout" }),
  ).toBeVisible();
});

test("column header opens Quick Add above the cards and keeps focus for repeat entry", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  await createTicket(w.member, w.projectId, { title: "Existing", status: "in_progress" });
  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  const region = column(page, "In Progress");
  const trigger = region.getByRole("button", { name: "Add ticket to In Progress" });
  await trigger.click();
  const field = region.getByRole("textbox", { name: "New ticket title in In Progress" });
  await expect(field).toBeFocused();
  const existing = region.getByRole("button", { name: "WEB-1: Existing" });
  const editorBox = await field.boundingBox();
  const cardBox = await existing.boundingBox();
  if (!editorBox || !cardBox) throw new Error("The editor and card must both be visible");
  expect(editorBox.y + editorBox.height).toBeLessThanOrEqual(cardBox.y);
  for (const title of ["First entry", "Second entry"]) {
    await field.fill(title);
    await field.press("Enter");
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
  }
  await field.press("Escape");
  await expect(trigger).toBeFocused();
  await expect
    .poll(async () => (await board(w)).columns.in_progress.map((c) => c.title).sort())
    .toEqual(["Existing", "First entry", "Second entry"]);
});

test("list sorting keeps status groups and survives a reload", async ({ page, createWorld }) => {
  const w = await createWorld();
  const low = await createTicket(w.member, w.projectId, {
    title: "Low priority task",
    priority: "low",
    dueDate: "2026-12-05",
  });
  const urgent = await createTicket(w.member, w.projectId, {
    title: "Urgent task",
    priority: "urgent",
  });
  const high = await createTicket(w.member, w.projectId, {
    title: "High priority task",
    priority: "high",
    dueDate: "2026-12-01",
  });
  const inProgress = await createTicket(w.member, w.projectId, {
    title: "In progress task",
    status: "in_progress",
  });

  await logInAs(page, w.member);
  await page.goto("/p/WEB?view=list&q=task");
  const todo = page.getByRole("region", { name: /^To Do/ });
  const rows = todo.locator("[data-ticket-key]");
  const rowKeys = () =>
    rows.evaluateAll((links) => links.map((link) => link.getAttribute("data-ticket-key")));
  const sortBy = async (label: string) => {
    await page.getByRole("combobox", { name: "Sort tickets" }).click();
    await page.getByRole("option", { name: label, exact: true }).click();
  };

  await expect.poll(rowKeys).toEqual([low.key, urgent.key, high.key]);
  await sortBy("Priority");
  await expect(page).toHaveURL(/[?&]sort=priority(?:&|$)/);
  await expect.poll(rowKeys).toEqual([urgent.key, high.key, low.key]);
  await expect(page.getByRole("region", { name: /^In Progress/ }).getByRole("link")).toContainText(
    inProgress.key,
  );

  await sortBy("Due date");
  await expect.poll(rowKeys).toEqual([high.key, low.key, urgent.key]);
  await page.reload();
  await expect.poll(rowKeys).toEqual([high.key, low.key, urgent.key]);
  await expect(page).toHaveURL(/[?&]q=task(?:&|$)/);

  await sortBy("Board order");
  await expect(page).not.toHaveURL(/[?&]sort=/);
  await expect.poll(rowKeys).toEqual([low.key, urgent.key, high.key]);
});

test("the card follows the pointer and stays in the target column on drop", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, { title: "Drag me" });
  await logInAs(page, w.member);
  await page.goto("/p/WEB");

  const cardName = `${t.key}: Drag me`;
  const source = column(page, "To Do");
  const target = column(page, "In Progress");
  const card = source.getByRole("button", { name: cardName });
  const targetCard = target.getByRole("button", { name: cardName });
  await expect(card).toBeVisible();

  // dnd-kit starts a drag after the pointer moves 5px, so move in steps, not one jump.
  const from = await card.boundingBox();
  const to = await target.boundingBox();
  if (!from || !to) throw new Error("card or column is not on screen");
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 20 });
  await expect(targetCard).toHaveAttribute("aria-pressed", "true");
  const preview = page.getByText("Drag me", { exact: true }).filter({ visible: true });
  await expect(preview).toHaveCount(1);
  await expect.poll(async () => (await preview.boundingBox())?.x ?? 0).toBeGreaterThan(to.x);

  // Watch for a brief return to the source. The final board alone would miss the jump.
  const snapBack = await source.evaluateHandle((element, key) => {
    const returned = { value: false };
    const observer = new MutationObserver(() => {
      if (element.querySelector(`[data-ticket-key="${key}"]`)) returned.value = true;
    });
    observer.observe(element, { childList: true, subtree: true });
    return { returned, observer };
  }, t.key);

  await page.mouse.up();
  await expect(targetCard).toBeVisible();
  await expect(targetCard).not.toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => (await board(w)).columns.in_progress.map((c) => c.id))
    .toEqual([t.id]);
  await expect(page.getByText("Drag me", { exact: true })).toHaveCount(1);
  const returnedToSource = await snapBack.evaluate(({ returned, observer }) => {
    observer.disconnect();
    return returned.value;
  });
  expect(returnedToSource).toBe(false);
});

test("adds a comment on a ticket", async ({ page, createWorld }) => {
  const w = await createWorld();
  const t = await createTicket(w.owner, w.projectId, { title: "Needs a comment" });
  await logInAs(page, w.member);
  await page.goto(`/p/WEB/t/${t.key}`);
  // Wait for the (empty) comment list to load before posting, like a person would.
  await expect(page.getByText("No comments yet. Start the conversation.")).toBeVisible();

  const editor = page.getByRole("textbox", { name: "Write a comment" });
  await editor.fill("Reproduced on Chrome.");
  await page.getByRole("button", { name: "Comment", exact: true }).click();

  await expect(page.getByRole("article", { name: "Comment by member" })).toContainText(
    "Reproduced on Chrome.",
  );
  // The UI shows the comment before the server confirms it, so poll the API until it's saved.
  await expect
    .poll(async () => {
      const list = await json<CommentsResponse>(
        await w.owner.api.get(`/api/tickets/${t.id}/comments`),
      );
      return list.comments.map((c) => JSON.stringify(c.bodyJson));
    })
    .toEqual([expect.stringContaining("Reproduced on Chrome.")]);
});
