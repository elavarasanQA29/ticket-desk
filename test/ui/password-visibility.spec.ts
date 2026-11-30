import type { Locator, Page } from "@playwright/test";
import { invitation } from "../../src/server/db/schema";
import { createOrg, db, expect, PASSWORD, test } from "../support/fixtures";

// Next dev compiles the invite, profile and member settings pages on first visit.
test.describe.configure({ timeout: 90_000 });

const NEW_PASSWORD = "new-test-password-456";

function passwordToggle(page: Page, id: string, action: "Show" | "Hide") {
  return page
    .getByRole("button", { name: `${action} password`, exact: true })
    .and(page.locator(`[aria-controls="${id}"]`));
}

async function checkToggle(page: Page, input: Locator, id: string, password = PASSWORD) {
  const show = passwordToggle(page, id, "Show");
  const hide = passwordToggle(page, id, "Hide");
  await input.waitFor({ state: "visible" });
  await expect(input).toHaveAttribute("type", "password");
  await input.fill(password);
  await input.press("Tab");
  await expect(show).toBeFocused();
  await page.keyboard.press("Space");
  await expect(input).toHaveAttribute("type", "text");
  await expect(input).toHaveValue(password);
  await hide.click();
  await expect(input).toHaveAttribute("type", "password");
  await expect(input).toHaveValue(password);
}

test("shows and hides the login password and still signs in", async ({ page, createUser }) => {
  const user = await createUser(await createOrg(), "member");
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(user.email);
  await checkToggle(page, page.getByLabel("Password", { exact: true }), "password");
  await expect(page).toHaveURL(/\/login$/);

  const signedIn = page.waitForResponse("**/api/auth/sign-in/email");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  expect((await signedIn).ok()).toBe(true);
});

for (const existingAccount of [false, true]) {
  test(`shows and hides passwords on an invite for ${existingAccount ? "an existing" : "a new"} account`, async ({
    page,
    createUser,
  }) => {
    const orgId = await createOrg();
    const inviter = await createUser(orgId, "owner");
    const email = existingAccount
      ? (await createUser(await createOrg(), "member")).email
      : `${crypto.randomUUID()}@test.example`;
    const id = crypto.randomUUID();
    await db.insert(invitation).values({
      id,
      email,
      organizationId: orgId,
      inviterId: inviter.id,
      role: "member",
      expiresAt: new Date(Date.now() + 60_000),
    });

    await page.goto(`/invite/${id}`);
    const password = page.getByLabel(existingAccount ? "Password" : "Choose a password", {
      exact: true,
    });
    const confirm = page.getByLabel("Confirm password", { exact: true });
    await checkToggle(page, password, "password");
    if (existingAccount) {
      await expect(confirm).toHaveCount(0);
    } else {
      await page.getByLabel("Your name").fill("New member");
      await checkToggle(page, confirm, "confirm", NEW_PASSWORD);
      await passwordToggle(page, "confirm", "Show").click();
      await expect(password).toHaveAttribute("type", "password");
      await page.getByRole("button", { name: "Join" }).click();
      await expect(page.getByRole("main").getByRole("alert")).toHaveText("The passwords don't match.");
      await confirm.fill(PASSWORD);
    }

    const accepted = page.waitForResponse(`**/api/invitations/${id}/accept`);
    await page.getByRole("button", { name: "Join" }).click();
    expect((await accepted).ok()).toBe(true);
  });
}

test("toggles each profile password independently and masks them after saving", async ({
  page,
  createUser,
}) => {
  const user = await createUser(await createOrg(), "member");
  await page.context().addCookies((await user.api.storageState()).cookies);
  await page.goto("/profile");

  const current = page.getByLabel("Current password", { exact: true });
  const next = page.getByLabel("New password", { exact: true });
  const confirm = page.getByLabel("Confirm new password", { exact: true });
  await checkToggle(page, current, "current-password");
  await checkToggle(page, next, "new-password", NEW_PASSWORD);
  await checkToggle(page, confirm, "confirm-password", NEW_PASSWORD);

  await passwordToggle(page, "new-password", "Show").click();
  await expect(current).toHaveAttribute("type", "password");
  await expect(confirm).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed. Other devices are logged out.")).toBeVisible();
  for (const input of [current, next, confirm]) {
    await expect(input).toHaveValue("");
    await expect(input).toHaveAttribute("type", "password");
  }
});

test("masks the temporary password by default and after reopening the dialog", async ({
  page,
  createUser,
  anon,
}) => {
  const orgId = await createOrg();
  const admin = await createUser(orgId, "admin");
  const member = await createUser(orgId, "member");
  await page.context().addCookies((await admin.api.storageState()).cookies);
  await page.goto("/settings/members");

  const actions = page.getByRole("button", { name: "Actions for member" });
  const reset = page.getByRole("menuitem", { name: "Set temporary password" });
  const dialog = page.getByRole("dialog", { name: "Set a temporary password" });
  const input = dialog.getByLabel("New password", { exact: true });
  await actions.click();
  await reset.click();
  await checkToggle(page, input, "temp-password", NEW_PASSWORD);
  await passwordToggle(page, "temp-password", "Show").click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await actions.click();
  await reset.click();
  await expect(input).toHaveValue("");
  await expect(input).toHaveAttribute("type", "password");
  await input.fill(NEW_PASSWORD);
  await passwordToggle(page, "temp-password", "Show").click();
  await dialog.getByRole("button", { name: "Set password" }).click();
  await expect(dialog).toBeHidden();
  const response = await anon.post("/api/auth/sign-in/email", {
    data: { email: member.email, password: NEW_PASSWORD },
  });
  expect(response.ok()).toBe(true);
});
