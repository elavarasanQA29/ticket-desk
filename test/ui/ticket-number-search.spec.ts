import { createTicket, expect, test } from "../support/fixtures";

test("typing a bare ticket number finds it on the board and in the command palette", async ({
  page,
  createWorld,
}) => {
  test.slow();
  const w = await createWorld();
  await createTicket(w.member, w.projectId, { title: "Login page" }); // WEB-1
  await createTicket(w.member, w.projectId, { title: "Checkout bug" }); // WEB-2
  await createTicket(w.member, w.projectId, { title: "Profile page" }); // WEB-3

  await page.context().addCookies((await w.member.api.storageState()).cookies);
  await page.goto("/p/WEB");
  const card = (key: string, title: string) =>
    page.getByRole("button", { name: `${key}: ${title}` });
  await expect(card("WEB-1", "Login page")).toBeVisible({ timeout: 20_000 });

  // Board search box.
  await page.getByRole("searchbox", { name: "Search tickets" }).fill("2");
  await expect(page).toHaveURL(/[?&]q=2(?:&|$)/);
  await expect(card("WEB-2", "Checkout bug")).toBeVisible();
  await expect(card("WEB-1", "Login page")).toBeHidden();
  await expect(card("WEB-3", "Profile page")).toBeHidden();

  // Command palette.
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog", { name: "Command palette" });
  await palette.getByRole("combobox").fill("#2");
  const result = palette.getByRole("option", { name: /WEB-2\s*Checkout bug/ });
  await expect(result).toBeVisible();
  await expect(palette.getByRole("option", { name: /WEB-1|WEB-3/ })).toHaveCount(0);
  await result.click();
  await expect(page).toHaveURL(/\/p\/WEB\/t\/WEB-2(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Checkout bug" })).toBeVisible();
});
