import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import type { TicketDetail } from "@shared/schemas";
import { tickets } from "../../src/server/db/schema";
import { createTicket, db, expect, test, type TestUser } from "../support/fixtures";

const DAY = 24 * 60 * 60 * 1000;

/** Give the browser the user's session, so the test starts logged in. */
async function logInAs(page: Page, u: TestUser) {
  await page.context().addCookies((await u.api.storageState()).cookies);
}

async function finishedDaysAgo(t: TicketDetail, days: number) {
  await db
    .update(tickets)
    .set({ status: "done", completedAt: Date.now() - days * DAY })
    .where(eq(tickets.id, t.id));
}

const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });

test("old Done tickets are on the Archive page, can be searched and reopened", async ({
  page,
  createWorld,
}) => {
  const w = await createWorld();
  const recent = await createTicket(w.owner, w.projectId, { title: "Shipped this week" });
  const old = await createTicket(w.owner, w.projectId, { title: "Shipped four days ago" });
  await finishedDaysAgo(recent, 2);
  await finishedDaysAgo(old, 4);

  await logInAs(page, w.member);
  await page.goto("/p/WEB");
  const done = column(page, "Done");
  await expect(done.getByText("Shipped this week")).toBeVisible();
  await expect(done.getByText(old.title)).toHaveCount(0);

  await done.getByRole("link", { name: "View archive (1)" }).click();
  await expect(page).toHaveURL(/\/p\/WEB\/archive$/);
  await expect(page.getByRole("heading", { name: /Archive/ })).toBeVisible();
  await expect(
    page.getByText(/Done tickets move here 3 days after they are finished/),
  ).toBeVisible();
  const list = page.getByRole("list", { name: "Archived tickets" });
  await expect(list.getByRole("link", { name: old.title })).toBeVisible();
  await expect(list.getByText("Shipped this week")).toHaveCount(0);

  const search = page.getByRole("searchbox", { name: "Search the archive" });
  await search.fill("nothing like this");
  await expect(page.getByText("No archived tickets match “nothing like this”.")).toBeVisible();
  await search.fill(old.key);
  await expect(list.getByRole("link", { name: old.title })).toBeVisible();
  await search.fill("");

  await page.getByRole("button", { name: `Reopen ${old.key}` }).click();
  await expect(page.getByText(`Moved ${old.key} back to To Do`)).toBeVisible();
  await expect(page.getByText("Nothing in the archive yet.")).toBeVisible();

  await page.getByRole("link", { name: "WEB board" }).click();
  await expect(column(page, "To Do").getByText(old.title)).toBeVisible();
  await expect(done.getByRole("link", { name: /View archive/ })).toHaveCount(0);
});

test("the list view links to the archive too", async ({ page, createWorld }) => {
  const w = await createWorld();
  const old = await createTicket(w.owner, w.projectId, { title: "Old work" });
  await finishedDaysAgo(old, 20);

  await logInAs(page, w.member);
  await page.goto("/p/WEB?view=list");
  await page.getByRole("link", { name: "View archive (1)" }).click();
  await expect(page).toHaveURL(/\/p\/WEB\/archive$/);
  await expect(page.getByRole("link", { name: /Old work/ })).toBeVisible();
});

test("shows a clear message for an unknown project", async ({ page, createWorld }) => {
  const w = await createWorld();
  await logInAs(page, w.member);
  await page.goto("/p/NOPE/archive");
  await expect(page.getByRole("heading", { name: "No project called NOPE" })).toBeVisible();
});
